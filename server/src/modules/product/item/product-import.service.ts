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
  toCompareKey,
  normalizeCodeInput,
} from '@butler/api-contracts';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { dupKeyOf } from './product-duplicate.js';
import { ProductInsertService } from './product-insert.service.js';
import { disabledMessage, type MasterDataRow } from '../master-data/master-data-name.js';
import { MasterDataBrandService } from '../master-data/master-data-brand.service.js';
import { nextAutoCode, writeWithAutoCode } from './product-code.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { applyStatementBudget, businessTxOptions } from '../../../common/db/statement-budget.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { finishWrite } from '../../../common/crud/complete.js';

// 商品 Excel 批量导入（3.1）：逐行独立事务，单行失败不影响其他行（逐行反馈原因）；分类/单位按名解析、品牌顺手新建、编码空则自动生成；建档走 ProductInsertService（与手工建档同一份链路），防重只拦强匹配。
@Injectable()
export class ProductImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    // 建档链路只有一份：导入只负责解析/编码/逐行事务，品牌锁读、防重、期初、价格历史全在命令里
    private readonly inserter: ProductInsertService,
    // 品牌"按名解析或新建"只有 ensure 一份实现（P2002 并发回读、停用拦截、BRAND_ENSURE 留痕都在里面）；
    // 导入侧曾自己 create + guardDb，并发同名时会把「品牌已存在」当行错误，实际上该行可以直接复用
    private readonly brands: MasterDataBrandService,
  ) {}

  // rawRows 是 unknown[]，行校验在服务层逐行做、端点只守信封（对象数组 + 行数上限）：一行名字空着只让那一行失败，不整批 400
  async import(
    rawRows: unknown[],
    operator: JwtUserPayload,
    ip: string,
  ) {
    // 先逐行解析：失败的行记下原因，留给下面的结果表，不 throw（throw 会中断整批）
    // 行号优先用客户端回传的 Excel 真实行号（空行被跳过时下标会与用户看到的行号错位）；
    // 旧客户端/其它调用方不带 row 时回落成下标 +1。
    const rowNoOf = (raw: unknown, i: number): number => {
      const v = (raw as { row?: unknown } | null)?.row;
      return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : i + 1;
    };
    const parsed = rawRows.map((raw, i) => {
      const r = ProductImportRowSchema.safeParse(raw);
      return r.success
        ? ({ ok: true as const, row: rowNoOf(raw, i), data: r.data })
        : ({
            ok: false as const,
            row: rowNoOf(raw, i),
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
    // 按名解析一律走 toCompareKey：存量脏档名与模板脏输入两侧同键归一，不因不可见字符误报「不存在」
    const unitByName = new Map(units.map((u) => [toCompareKey(u.name), u]));
    // 值统一 MasterDataRow（预载/变体回查/随手建三来源同形），status 供停用拦截
    const brandByName = new Map<string, MasterDataRow>(brands.map((b) => [toCompareKey(b.name), b]));

    // 批内唯一性：键 → 行号。文件里先出现的行建成功了，后面的同键行直接报「与本批第 N 行重复」，不必等数据库唯一索引报错（2026-11-02 硬约束）
    const dupKeyRows = new Map<string, number>();

    // 编码预检：留空逐行向计数器取号；手填须与库内不重复（DB 唯一索引兜底）且文件内不重复；按 lower(code) 比对以对齐大小写不敏感的唯一索引，否则预检会放过 abc 与 ABC，退化成 P2002 行级报错。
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
    // 因「已存在同名同规格」被跳过的行数：结果逐行只报成败，这条汇总进审计
    let dupSkippedRows = 0;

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
        // 层级上限与建档同源（CATEGORY_MAX_LEVEL）：超了直接行级报错，别让脏路径在 categories 里逐级找下去——文案说「最多 5 级」就必须真按 5 级判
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

        // 3. 解析/新建品牌（与品牌管理同语义）：忽略大小写匹配已有防变体重档，停用拦行报错。
        // 新建统一走 MasterDataBrandService.ensure：并发同名由 ensure 内部的 P2002 回读兜住并复用已建行
        // （旧实现自己 create + guardDb，两个导入同时在跑时后到的那行会被判「品牌已存在」整行失败，
        // 明明品牌已经在库、商品完全可以挂上去）；留痕也随 ensure 走 BRAND_ENSURE，不再有第二套创建语义。
        let brandId: bigint | null = null;
        if (r.brandName.trim()) {
          // 品牌名与表单同口径：importColumn 走同一个 toSingleLine → L0（含全角字母数字转半角 + 空白压缩），这里再判全角就会比表单更严，让导入侧拒掉 Ω 这类表单能收的名字
          const name = r.brandName.trim();
          const key = toCompareKey(name);
          let brand = brandByName.get(key);
          if (brand == null) {
            const ensured = await this.brands.ensure({ name }, operator, ip);
            // ensure 只返回 id/name：新建或命中的品牌都保证是启用态（停用会让它抛 BRAND_DISABLED），
            // 这里补 status 只为与预载行同形，供下面的统一停用判定
            brand = { id: BigInt(ensured.id), name: ensured.name, status: BRAND_STATUS.ENABLED };
            brandByName.set(key, brand);
          }
          if (brand.status === BRAND_STATUS.DISABLED) {
            throw new Error(disabledMessage('品牌', name));
          }
          brandId = brand.id;
        }

        // 4. 编码（留空 = 服务端取号）：归一在本层（要先拿到码才能做批内查重）；形态判定（禁空白/字符集/至少一个可搜字符/P+数字保留段）不在这里各判一遍——命令里的 assertCodeShape 是唯一实现，它抛的 BizException 同样按行传播，坏码还是只废这一行
        // 取号推迟到第 6 步真正写入时才做（2026-11-03）：批内重名/单位停用这类行错误在取号之前就失败，不该白烧一个号
        const manualCode = normalizeCodeInput(r.code);
        // 系统自己发的号是 P+数字保留段形态，命令里的形态闸门要跳过保留段判定（只判手填来源）
        const codeGenerated = manualCode === '';
        if (manualCode) {
          if (usedCodes.has(manualCode.toLowerCase())) throw new Error(`编码"${manualCode}"已存在`);
          usedCodes.add(manualCode.toLowerCase());
        }

        // 5. 唯一性（名称+规格+品牌）：批内先自检，批外由数据库唯一索引兜——导入里「同名不同规格」是合法常态，只有三元组全同才拦
        const spec = r.spec.trim() || null;
        const name = r.name.trim();
        const dupKey = dupKeyOf(name, spec, brandId);
        const dupRowNo = dupKeyRows.get(dupKey);
        if (dupRowNo != null) {
          throw new Error(`与本批第 ${dupRowNo} 行重名（同名同规格），本行未导入`);
        }

        // 6. 建档 + 期初库存 + 价格历史（行级独立事务；字段映射/品牌与单位锁读/唯一性兜底全在命令内，与手工建档零分叉）
        const aliases = r.aliases
          ? r.aliases.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
          : [];
        // 与手工建档同一套「撞号自愈」：自动号撞上已有 P 码时把计数器水位抬回后重取一次（见 product-code.writeWithAutoCode）
        const written = await writeWithAutoCode(this.prisma, {
          generated: codeGenerated,
          take: async () => {
            if (manualCode) return manualCode;
            const issued = await nextAutoCode(this.prisma);
            // 系统发的号也进批内已用集合：本批后面手填的行不能撞上它
            usedCodes.add(issued.toLowerCase());
            return issued;
          },
          write: (code) =>
            this.prisma.$transaction(async (tx) => {
              await applyStatementBudget(tx);
              return this.inserter.insert(
                tx,
                {
                  code,
                  name,
                  aliases,
                  spec,
                  categoryId,
                  brandId,
                  unitId,
                  salePrice: r.salePrice,
                  purchasePrice: r.purchasePrice,
                  minStock: r.minStock ?? null,
                  maxStock: r.maxStock ?? null,
                  status: PRODUCT_STATUS.ENABLED,
                  remark: null,
                  initialQty: r.initialQty ?? null,
                  creatorId: BigInt(operator.sub),
                },
                { codeGenerated },
                operator,
              );
            }, businessTxOptions()),
        });
        // 落库编码以写入时实际用的为准（水位自愈可能让自动号重取一次），结果表/批内登记都用它
        const code = written.code;
        // 本批内后续行要能看见刚建的这件：键就地登记，不重扫全表
        dupKeyRows.set(dupKey, rowNo);

        results.push({ row: rowNo, name, code, success: true, message: '' });
      } catch (e) {
        // 撞唯一键时补一句「已有的是哪条」：命令内不能查（事务已 aborted，25P02），这里事务已回滚可以查
        let dupCode: string | undefined;
        if (e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
          dupSkippedRows += 1;
          const dupKey = (e.bizDetails as { dupKey?: string } | undefined)?.dupKey;
          if (dupKey != null) {
            dupCode = (
              await this.prisma.product.findUnique({ where: { dupKey }, select: { code: true } })
            )?.code;
          }
        }
        results.push({
          row: rowNo,
          name: r.name,
          code: null,
          success: false,
          // 建档命令抛的是 BizException（唯一性/品牌停用），其 message 是响应体对象不是文案——行内原因必须取 bizMessage，否则导入结果表只剩「导入失败」；
          // 撞唯一键时给一句短文案（bizMessage 那句「请直接编辑它」是给表单用户的，放进结果表太长）
          message:
            e instanceof BizException
              ? dupCode != null
                ? `已存在同名同规格商品（编码 ${dupCode}），本行未导入`
                : e.bizMessage
              : e instanceof Error
                ? e.message
                : '导入失败',
        });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    const failCount = results.length - successCount;
    // 汇总审计与响应同在事务里（2026-11-06）：日志写不进去就不许报成功；行级事务各自独立，
    // 这里是一笔极短的事务，只写日志 + 幂等回填（@Idempotent 端点的 completed 不能落在事务外）
    return withWriteTx(this.prisma, { context: 'productImport' }, async (tx) => {
      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.PRODUCT,
          action: LOG_ACTIONS.PRODUCT_IMPORT,
          targetDesc: `商品批量导入（成功 ${successCount} / 失败 ${failCount}）`,
          detail: {
            successCount,
            failCount,
            ...(dupSkippedRows ? { duplicateSkippedRows: dupSkippedRows } : {}),
          },
          ip,
        },
        { tx },
      );
      return finishWrite(tx, { results, successCount, failCount });
    });
  }
}
