import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { dupKeyOf } from './product-duplicate.js';
import { toProductData, purchasePriceInput } from './product-data.js';
import { recordPriceHistory } from './product-price-history.js';
import { maxNumericCode, nextAvailableCode } from './product-code.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { costText, dec } from '../../common/utils/money.js';
import { OperationLogService } from '../system/operation-log.service.js';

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


  /**
   * 逐行独立事务导入，单行失败不影响其他行（逐行反馈成功/失败原因）。
   * 分类/单位按名称精确解析，品牌不存在则顺手新建；
   * 编码空则自动生成；同启用商品 名称+规格+品牌 全同行判失败（与建档防重同口径）。
   */
  async import(
    rows: Array<{
      code: string;
      name: string;
      aliases: string;
      categoryPath: string;
      brandName: string;
      spec: string;
      unitName: string;
      costPrice?: string;
      purchasePrice?: string;
      salePrice: string;
      initialQty?: string;
      minStock?: string;
      maxStock?: string;
    }>,
    operator: JwtUserPayload,
    ip: string,
  ) {
    // 预加载解析字典（分类两级全量 / 单位带状态——停用单位不可新建引用 / 品牌全量），避免逐行查库
    const [categories, units, brands] = await Promise.all([
      this.prisma.category.findMany({ select: { id: true, name: true, parentId: true } }),
      this.prisma.unit.findMany({ select: { id: true, name: true, status: true } }),
      this.prisma.brand.findMany({ select: { id: true, name: true } }),
    ]);
    const unitByName = new Map(units.map((u) => [u.name, u]));
    const brandByName = new Map(brands.map((b) => [b.name, b.id]));

    // 已有启用商品的防重索引（名称+规格+品牌，强判定口径与建档防重一致）
    const existing = await this.prisma.product.findMany({
      where: { status: 'enabled' },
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

    // 编码：自动生成 = 现有纯数字最大值顺延（手填可任意字符）；已占用的手填编码进黑名单
    let nextAutoCode = await maxNumericCode(this.prisma);
    const usedCodes = new Set(
      (
        await this.prisma.product.findMany({
          where: { code: { in: rows.map((r) => r.code).filter((c) => c !== '') } },
          select: { code: true },
        })
      ).map((r) => r.code),
    );

    const results: Array<{
      row: number;
      name: string;
      code: string | null;
      success: boolean;
      message: string;
    }> = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowNo = i + 1;
      try {
        // 1. 解析分类（路径按 / 分级，≤5 级；空 = 未分类）
        const segs = r.categoryPath.split('/').map((s) => s.trim()).filter(Boolean);
        let categoryId: bigint | null = null;
        if (segs.length) {
          let parentId: bigint | null = null;
          for (const seg of segs) {
            const found = categories.find(
              (c) => c.name === seg && (c.parentId ?? null) === parentId,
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
        const unit = unitByName.get(r.unitName.trim());
        if (!unit) {
          throw new Error(`单位"${r.unitName}"不存在，请先在单位管理中添加`);
        }
        if (unit.status === 'disabled') {
          throw new Error(`单位"${r.unitName}"已停用，请先在单位管理中启用`);
        }
        const unitId = unit.id;

        // 3. 解析/新建品牌（与品牌管理同语义：忽略大小写匹配已有防变体重档，停用拦行报错）
        let brandId: bigint | null = null;
        let brandName: string | null = null;
        if (r.brandName.trim()) {
          const name = r.brandName.trim();
          const known = brandByName.get(name);
          if (known) {
            brandId = known;
          } else {
            const existing = await this.prisma.brand.findFirst({
              where: { name: { equals: name, mode: 'insensitive' as const } },
              select: { id: true, status: true },
            });
            if (existing) {
              if (existing.status === 'disabled') {
                throw new Error(`品牌「${name}」已停用，请先在品牌管理中启用`);
              }
              brandByName.set(name, existing.id);
              brandId = existing.id;
            } else {
              const created = await guardDb(
                () =>
                  this.prisma.brand.create({
                    data: { name, creatorId: BigInt(operator.sub) },
                    select: { id: true, name: true },
                  }),
                {
                  unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: `品牌「${name}」已存在` },
                  context: 'productImport.brandCreate',
                },
              );
              brandByName.set(name, created.id);
              brandId = created.id;
            }
          }
          brandName = name;
        }

        // 4. 编码（手填任意字符组合；唯一性另有 DB unique 兜底）
        let code = r.code.trim();
        if (code) {
          if (usedCodes.has(code)) throw new Error(`编码"${code}"已存在`);
        } else {
          nextAutoCode = nextAvailableCode(nextAutoCode, usedCodes);
          code = nextAutoCode.toString();
        }
        usedCodes.add(code);

        // 5. 防重（与建档防重强提示同口径）
        const spec = r.spec.trim() || null;
        if (existingKeys.has(dupKeyOf(r.name.trim(), spec, brandName))) {
          throw new Error(`已存在高度疑似重复的商品（名称+规格+品牌相同）`);
        }

        // 6. 建档 + 期初库存（行级独立事务；字段映射与手工建档共用 toProductData）
        const aliases = r.aliases
          ? r.aliases.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
          : [];
        await this.prisma.$transaction(async (tx) => {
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
                    brandName,
                    unitId,
                    salePrice: r.salePrice,
                    minStock: r.minStock ?? null,
                    maxStock: r.maxStock ?? null,
                    status: 'enabled',
                    remark: null,
                  }),
                  ...purchasePriceInput(r.purchasePrice, operator),
                  avgCost: r.costPrice != null ? costText(r.costPrice) : null,
                  // 期初成本归档：与手工建档同口径（建档写入后不变）
                  initialAvgCost: r.costPrice != null ? costText(r.costPrice) : null,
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
