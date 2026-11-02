import { Injectable } from '@nestjs/common';
import {
  BRAND_STATUS,
  CATEGORY_MAX_LEVEL,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_STATUS,
  ProductImportRowSchema,
  UNIT_STATUS,
  codeIssue,
  isReservedAutoCode,
  toCompareKey,
  normalizeCodeInput,
} from '@butler/api-contracts';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { dupKeyOf } from './product-duplicate.js';
import { toProductData, purchasePriceInput } from './product-data.js';
import { disabledMessage, findMasterDataByName, type MasterDataRow } from '../master-data/master-data-name.js';
import { recordPriceHistory } from './product-price-history.js';
import { nextAutoCode } from './product-code.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { dec } from '../../../common/utils/money.js';
import { buildBrandSearchText } from '../../../common/utils/search-text.js';
import { lockBrandReference } from '../brand/brand-reference.js';
import { OperationLogService } from '../../system/operation-log.service.js';

/**
 * 商品 Excel 批量导入用例（REQUIREMENTS 3.1，M2 附带）：
 * 逐行独立事务，单行失败不影响其他行（逐行反馈成功/失败原因）。
 * 分类/单位按名称解析，品牌顺手新建；编码空则自动生成；
 * 同启用商品 名称+规格+品牌 全同行判失败（与建档防重同口径）。
 */
@Injectable()
export class ProductImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  // rawRows 是 unknown[]：行校验在这里逐行做（2026-11-02），端点只守信封（对象数组 + 行数上限）。
  // 这样"一行名字空着"只让那一行失败，而不是整批 1000 行 400。
  async import(
    rawRows: unknown[],
    operator: JwtUserPayload,
    ip: string,
    // 疑似重复确认放行（契约 ProductImportSchema.confirmed，默认 false = 硬拦）
    confirmed = false,
  ) {
    // 先逐行解析：失败的行记下原因，留给下面的结果表，不 throw（throw 会中断整批）
    const parsed = rawRows.map((raw, i) => {
      const r = ProductImportRowSchema.safeParse(raw);
      return r.success
        ? ({ ok: true as const, row: i + 1, data: r.data })
        : ({
            ok: false as const,
            row: i + 1,
            name: typeof (raw as { name?: unknown })?.name === 'string' ? (raw as { name: string }).name : '',
            message: r.error.issues.map((x) => x.message).join('；'),
          });
    });

    // 预加载解析字典（分类两级全量 / 单位与品牌带状态——停用档案不可新建引用），避免逐行查库
    const [categories, units, brands] = await Promise.all([
      this.prisma.category.findMany({ select: { id: true, name: true, parentId: true } }),
      this.prisma.unit.findMany({ select: { id: true, name: true, status: true } }),
      this.prisma.brand.findMany({ select: { id: true, name: true, status: true } }),
    ]);
    // 按名解析一律走 toCompareKey 归一键（2026-10-25 P2）：存量脏档名（零宽等）
    // 与模板脏输入两侧同键归一，导入不再因不可见字符误报"不存在"
    const unitByName = new Map(units.map((u) => [toCompareKey(u.name), u]));
    // 值统一 MasterDataRow（预载/变体回查/随手建三来源同形），status 供停用拦截
    const brandByName = new Map<string, MasterDataRow>(brands.map((b) => [toCompareKey(b.name), b]));

    // 已有启用商品的防重索引（名称+规格+品牌，强判定口径与建档防重一致）
    const existing = await this.prisma.product.findMany({
      where: { status: PRODUCT_STATUS.ENABLED },
      select: {
        name: true,
        spec: true,
        brandId: true,
        brand: { select: { name: true } },
      },
    });
    const existingKeys = new Set(
      existing.map((e) => dupKeyOf(e.name, e.spec, e.brand?.name ?? null)),
    );

    // 编码：留空 = 逐行向计数器取号（P1001 起，水位只增不退，删商品不还号）；
    // 手填需与库内已有编码不重复（DB 唯一索引兜底），同一份文件内也不许重复。
    // 已占用的手填编码进黑名单（这里查的是"库里已存在"，文件内重复另由 usedCodes 兜）。
    // 2026-10-31：按 lower(code) 比对——DB 侧唯一索引 products_code_lower_key 是大小写
    // 不敏感的，预检若敏感（Prisma 的 in 就是敏感比较）会放过 "abc" vs 库里的 "ABC"，
    // 让本该是"编码已存在"的友好预检退化成 DB 的 P2002 行级报错。
    const wantedCodes = parsed
      .flatMap((p) => (p.ok ? [normalizeCodeInput(p.data.code)] : []))
      .filter((c) => c !== '');
    const usedCodes = new Set<string>();
    if (wantedCodes.length > 0) {
      // 走 raw 是为了拿到 lower(code) 的比较口径（Prisma 无函数过滤）；Prisma.join 展开参数位
      const existing = await this.prisma.$queryRaw<Array<{ code: string }>>(
        Prisma.sql`SELECT "code" FROM "products" WHERE lower("code") IN (${Prisma.join(
          wantedCodes.map((c) => c.toLowerCase()),
        )})`,
      );
      for (const row of existing) usedCodes.add(row.code.toLowerCase());
    }

    const results: Array<{
      row: number;
      name: string;
      code: string | null;
      success: boolean;
      message: string;
    }> = [];

    for (const p of parsed) {
      if (!p.ok) {
        results.push({ row: p.row, name: p.name, code: null, success: false, message: p.message });
        continue;
      }
      const r = p.data;
      const rowNo = p.row;
      try {
        // 1. 解析分类（路径按 / 分级，≤5 级；空 = 未分类）
        const segs = r.categoryPath.split('/').map((s) => s.trim()).filter(Boolean);
        // 层级上限与建档同源（CATEGORY_MAX_LEVEL）：超了直接行级报错，别让脏路径
        // 在 categories 里逐级找下去——文案说"最多 5 级"就必须真的按 5 级判
        if (segs.length > CATEGORY_MAX_LEVEL) {
          throw new Error(
            `分类路径"${r.categoryPath}"共 ${segs.length} 级，最多 ${CATEGORY_MAX_LEVEL} 级`,
          );
        }
        let categoryId: bigint | null = null;
        if (segs.length) {
          let parentId: bigint | null = null;
          for (const seg of segs) {
            const found = categories.find(
              (c) => toCompareKey(c.name) === toCompareKey(seg) && (c.parentId ?? null) === parentId,
            );
            if (!found) {
              throw new Error(
                `分类路径"${r.categoryPath}"不存在（各级用 / 分隔，最多 5 级）`,
              );
            }
            parentId = found.id;
          }
          categoryId = parentId;
        }

        // 2. 解析单位（停用即拦——停用档案不可新建引用）
        const unit = unitByName.get(toCompareKey(r.unitName));
        if (!unit) {
          throw new Error(`单位"${r.unitName}"不存在，请先在单位管理中添加`);
        }
        if (unit.status === UNIT_STATUS.DISABLED) {
          // 行级反馈（普通 Error）= 该行失败原因，非接口级错误；文案与品牌/商品侧同源
          throw new Error(disabledMessage('单位', r.unitName));
        }
        const unitId = unit.id;

        // 3. 解析/新建品牌（与品牌管理同语义：忽略大小写匹配已有防变体重档；
        //    停用拦行报错——预载精确名命中与变体回查两路同拦，判定与文案单点。
        //    匹配原语与预检/ensure 共用 master-data-name.ts，语义单源）
        let brandId: bigint | null = null;
        let brandName: string | null = null;
        if (r.brandName.trim()) {
          // 品牌名与表单同口径（2026-11-01）：`importColumn` 走的是同一个 toSingleLine → L0
          // （含全角字母数字转半角 + 空白压缩），所以这里不需要再判全角——多判一次就会比表单
          // 更严，让导入侧拒掉 `Ω` 这类表单能收的名字。
          const name = r.brandName.trim();
          let brand = brandByName.get(toCompareKey(name));
          if (brand == null) {
            const existing = await findMasterDataByName(this.prisma, 'brand', name);
            if (existing) {
              brandByName.set(toCompareKey(name), existing);
              brand = existing;
            } else {
              const created = await guardDb(
                () =>
                  this.prisma.brand.create({
                    data: {
                      name,
                      searchToken: buildBrandSearchText(name),
                      creatorId: BigInt(operator.sub),
                    },
                    select: { id: true, name: true, status: true },
                  }),
                {
                  unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: `品牌「${name}」已存在` },
                  context: 'productImport.brandCreate',
                },
              );
              brandByName.set(toCompareKey(name), created);
              brand = created;
            }
          }
          if (brand.status === BRAND_STATUS.DISABLED) {
            throw new Error(disabledMessage('品牌', name));
          }
          brandId = brand.id;
          brandName = name;
        }

        // 4. 编码（留空 = 服务端取号；手填与表单同口径：归一（空白形态统一 + 全角段转半角）后
        //    判禁空白/字符集/至少一个字符，再判 P+数字保留段）
        let code = normalizeCodeInput(r.code);
        if (code) {
          // 形态判定按行判（不放契约里）：坏码只让这一行失败，其余照建
          const issue = codeIssue(code);
          if (issue) {
            throw new Error(`编码"${code}"${issue}`);
          }
          if (isReservedAutoCode(code)) {
            throw new Error(`编码"${code}"是系统自动编码保留段（P+数字），请换一个`);
          }
          if (usedCodes.has(code.toLowerCase())) throw new Error(`编码"${code}"已存在`);
        } else {
          code = await nextAutoCode(this.prisma);
        }
        usedCodes.add(code.toLowerCase());

        // 5. 防重（与建档防重强提示同口径）
        // 2026-10-27：手工建档在 confirmed=true 时放行疑似重复（需求 3.1 是「强提示 +
        // 人工确认」，不是禁止），导入这边原本无条件硬拦——两处口径不一致，用户确认后
        // 仍无法导入同名同规格商品。现在 confirmed 透传到行级判定；编码冲突、档案停用
        // 等结构性错误不受影响（那些不是"疑似"）。
        const spec = r.spec.trim() || null;
        if (!confirmed && existingKeys.has(dupKeyOf(r.name.trim(), spec, brandName))) {
          throw new Error(`已存在高度疑似重复的商品（名称+规格+品牌相同）`);
        }

        // 6. 建档 + 期初库存（行级独立事务；字段映射与手工建档共用 toProductData）
        const aliases = r.aliases
          ? r.aliases.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
          : [];
        await this.prisma.$transaction(async (tx) => {
          // P0（方案 A 遗留收口）：品牌引用在事务内用 FOR SHARE 锁读复检。品牌解析/预载在
          // 事务外完成，可能已过期——导入期间品牌被停用/删除时，此处 fresh 判定兜住，
          // 避免新商品挂上已停用品牌；与品牌改名/停用更新互斥，serialize 到本行提交。
          // fresh.name 回写规范化品牌名（供下方防重记录用规范名）。
          if (brandId != null) {
            const fresh = await lockBrandReference(tx, brandId);
            if (!fresh) throw new Error('所选品牌不存在或已被删除');
            if (fresh.status === BRAND_STATUS.DISABLED) {
              throw new Error(disabledMessage('品牌', fresh.name));
            }
            brandName = fresh.name;
          }
          const row = await guardDb(
            () =>
              tx.product.create({
                data: {
                  ...toProductData({
                    code,
                    name: r.name.trim(),
                    aliases,
                    spec,
                    categoryId,
                    brandId,
                    unitId,
                    salePrice: r.salePrice,
                    minStock: r.minStock ?? null,
                    maxStock: r.maxStock ?? null,
                    status: PRODUCT_STATUS.ENABLED,
                    remark: null,
                  }),
                  ...purchasePriceInput(r.purchasePrice, operator),
                  creatorId: BigInt(operator.sub),
                },
                select: { id: true },
              }),
            { unique: { code: ERR.PRODUCT.CODE_EXISTS, message: `商品编码"${code}"已存在` } },
          );
          if (r.initialQty != null && dec(r.initialQty).gt(0)) {
            await this.inventory.initStock(tx, {
              productId: Number(row.id),
              qty: r.initialQty,
              operatorId: Number(operator.sub),
            });
          }
          // 价格历史首行（与手工建档同口径：from = null 表建档）
          await recordPriceHistory(tx, row.id, operator.username, [
            { target: 'sale', from: null, to: r.salePrice },
            { target: 'purchase', from: null, to: r.purchasePrice ?? null },
          ]);
        });

        existingKeys.add(dupKeyOf(r.name.trim(), spec, brandName));
        results.push({ row: rowNo, name: r.name.trim(), code, success: true, message: '' });
      } catch (e) {
        results.push({
          row: rowNo,
          name: r.name,
          code: null,
          success: false,
          message: e instanceof Error ? e.message : '导入失败',
        });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_IMPORT,
      targetDesc: `商品批量导入（成功 ${successCount} / 失败 ${results.length - successCount}）`,
      detail: { successCount, failCount: results.length - successCount },
      ip,
    });
    return {
      results,
      successCount,
      failCount: results.length - successCount,
    };
  }
}
