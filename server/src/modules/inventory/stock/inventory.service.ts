import { Injectable } from '@nestjs/common';
import { INVENTORY_BIZ_TYPES, INVENTORY_BIZ_TYPE_NAMES } from '@butler/api-contracts';
import type { InventoryBizType, StockListQuery } from '@butler/api-contracts';
import type Decimal from 'decimal.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { add, dec, moneyText, qtyText, type DecInput } from '../../../common/utils/money.js';
import { collectDescendantIds } from '../../../common/utils/category-descendants.js';
import { splitKeywords } from '../../../common/utils/search-text.js';
import { keywordWordSql, resolveKeywordBrandIds } from '../../../common/utils/brand-keyword.js';
// 跨模块纯函数引用（无 DI 依赖）：库存关键词检索与商品列表共用同一颗排序引擎
import { relevanceOrderSql } from '../../product/item/product-search-rank.js';

/**
 * 库存服务——全系统库存唯一写入入口（铁律 7 / 规则 B1）：
 * 事务内 SELECT ... FOR UPDATE 锁 inventories 行 → 更新库存 → 写 inventory_records 流水
 * → 提交，任一步失败整体回滚。其他模块（采购/销售/盘点/冲正）一律通过本服务变更库存，
 * 禁止直写 inventories。
 * 数量（money.md string 模式）：changeQty 接受 DecInput，锁内读数与落库全程 canonical 文本。
 * 负库存允许（2026-10-06 定稿，撤销 v1 禁止超卖）：库存是台账非实物计数——负数 = 实物
 * 已出、账未入（先卖后补采/漏入库），是"待补录入库"的运营信号不是数据错误，流水/预警
 * 如实呈现负值，补采购入库即回正。
 */

// 交互式事务客户端：调用方在自己的 $transaction 内传入
type Tx = Prisma.TransactionClient;

// 实时库存行 include（关键词/非关键词两条查询路径共用，toStockItem 载荷契约）
const stockInclude = {
  category: { select: { name: true } },
  brand: { select: { name: true } },
  unit: { select: { name: true } },
  inventory: { select: { qty: true } },
} as const;

export interface StockChangeInput {
  productId: number;
  // 变动数量：＋入库 / －出库（支持小数，DECIMAL(12,2)；接受 Decimal/string/number）
  changeQty: DecInput;
  bizType: InventoryBizType;
  bizId?: number | null;
  operatorId?: number | null;
  remark?: string | null;
}

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 库存变更（唯一入口）。调用方负责把本方法放进自己的业务事务：
   *   await this.prisma.$transaction(async (tx) => { ...; await this.inventory.changeStock(tx, {...}); })
   * 行锁保证同一商品的并发变动串行化，after_qty 由锁内读数推导（规则 A1 恒等式）。
   */
  async changeStock(tx: Tx, input: StockChangeInput): Promise<{ afterQty: string }> {
    const productId = BigInt(input.productId);

    // 行存在性 + 行锁（2026-10-22 审计修并发首插）：
    // 旧实现「SELECT ... FOR UPDATE 查不到 → create」在没有行时**锁不到任何东西**，
    // 两个并发事务会双双走到 create，后者撞 inventories_product_id_key 23505——
    // 一个合法业务因为唯一键报错失败。改为先原子 upsert（ON CONFLICT DO NOTHING），
    // 再统一 FOR UPDATE 读：此后所有同商品变更在锁上串行。
    await tx.$executeRaw`
      INSERT INTO inventories (product_id, qty, updated_at)
      VALUES (${productId}, 0, now())
      ON CONFLICT (product_id) DO NOTHING
    `;
    const rows = await tx.$queryRaw<Array<{ id: bigint; qty: string }>>`
      SELECT id, qty::text AS qty FROM inventories WHERE product_id = ${productId} FOR UPDATE
    `;
    if (rows.length === 0) {
      // upsert 之后不可能为空；显式失败而不是静默用 0 继续（否则 after_qty 透支台账）
      throw new Error(`库存行缺失（product_id=${input.productId}）`);
    }
    const inventoryId = rows[0]!.id;
    const currentQty: Decimal = dec(rows[0]!.qty);

    // 锁内读数推导 after_qty（规则 A1 恒等式）；Decimal 运算，杜绝浮点尾差。
    // 负数照记（2026-10-06 负库存放开）——不拦截不归零，台账如实
    const after = add(currentQty, input.changeQty);

    await tx.inventory.update({
      where: { id: inventoryId },
      data: { qty: moneyText(after) },
    });
    await tx.inventoryRecord.create({
      data: {
        productId,
        changeQty: qtyText(input.changeQty),
        afterQty: qtyText(after),
        bizType: input.bizType,
        bizId: input.bizId != null ? BigInt(input.bizId) : null,
        operatorId: input.operatorId != null ? BigInt(input.operatorId) : null,
        remark: input.remark ?? null,
      },
    });
    return { afterQty: qtyText(after) };
  }

  /**
   * 批量库存变更（2026-10-27）：语义与 changeStock 完全等价（锁内读账面 → 锁内算 after →
   * 锁内写回 + 写流水，A1 恒等式不变），但把「每商品 4 条语句」压成「固定 4 条语句」。
   *
   * 为什么需要：盘点确认是唯一会一次改上千行的业务。逐行调用 changeStock 时每行约 3~9ms
   * （实测：300 行 2839ms、1200 行撞 Prisma 交互事务默认 5s → P2028 回滚），
   * 商品上千的商家必然盘不完就超时。批量后耗时与行数基本无关。
   *
   * 加锁顺序：product_id 升序——与采购/销售退货/盘点确认同一口径（防成环死锁）。
   * 同商品多笔变更会合并成一条净额流水；盘点场景每商品至多一行，无差异。
   */
  async changeStockBatch(tx: Tx, inputs: ReadonlyArray<StockChangeInput>): Promise<void> {
    if (inputs.length === 0) return;

    // 1) 同商品多笔合并成净额（锁与流水都只按商品一条）
    const merged = new Map<
      string,
      {
        changeQty: Decimal;
        bizType: string;
        bizId: bigint | null;
        operatorId: bigint | null;
        remark: string | null;
      }
    >();
    for (const input of inputs) {
      const key = String(input.productId);
      const prev = merged.get(key);
      merged.set(key, {
        changeQty: prev ? add(prev.changeQty, input.changeQty) : dec(input.changeQty),
        bizType: input.bizType,
        bizId: input.bizId != null ? BigInt(input.bizId) : null,
        operatorId: input.operatorId != null ? BigInt(input.operatorId) : null,
        remark: input.remark ?? null,
      });
    }
    const productIds = [...merged.keys()]
      .map((k) => BigInt(k))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    // 2) 缺行补齐——与 changeStock 同款 ON CONFLICT DO NOTHING（行锁锁不到不存在的行）
    const idValues = Prisma.join(productIds.map((id) => Prisma.sql`(${id}::bigint)`));
    await tx.$executeRaw`
      INSERT INTO inventories (product_id, qty, updated_at)
      SELECT v.product_id, 0, now() FROM (VALUES ${idValues}) AS v(product_id)
      ON CONFLICT (product_id) DO NOTHING
    `;

    // 3) 一次锁住全部目标行（ORDER BY product_id 固化锁序）
    const idList = Prisma.join(productIds.map((id) => Prisma.sql`${id}::bigint`));
    const rows = await tx.$queryRaw<Array<{ id: bigint; product_id: bigint; qty: string }>>`
      SELECT id, product_id, qty::text AS qty FROM inventories
      WHERE product_id IN (${idList})
      ORDER BY product_id
      FOR UPDATE
    `;
    if (rows.length !== productIds.length) {
      // 补齐后行数必须一致；少行说明商品被并发删除，显式失败而不是静默少调
      throw new Error(`库存行缺失：期望 ${productIds.length} 行，实际锁定 ${rows.length} 行`);
    }

    // 4) 锁内推导 after_qty（Decimal 运算、零往返），负数照记（负库存放开）
    const updates = rows.map((row) => {
      const entry = merged.get(String(row.product_id))!;
      return {
        id: row.id,
        productId: row.product_id,
        changeQty: qtyText(entry.changeQty),
        afterQty: qtyText(add(dec(row.qty), entry.changeQty)),
        bizType: entry.bizType,
        bizId: entry.bizId,
        operatorId: entry.operatorId,
        remark: entry.remark,
      };
    });

    // 5) 一条语句写回全部库存行（raw 不会触发 @updatedAt，必须自己设 updated_at）
    const qtyValues = Prisma.join(
      updates.map((u) => Prisma.sql`(${u.id}::bigint, ${u.afterQty}::numeric)`),
    );
    await tx.$executeRaw`
      UPDATE inventories AS i SET qty = v.qty, updated_at = now()
      FROM (VALUES ${qtyValues}) AS v(id, qty)
      WHERE i.id = v.id
    `;

    // 6) 一条语句写全部流水（inventory_records 只增不改，规则 B4）
    //    坑㊸：PG 的 VALUES 列别名不接受类型标注，cast 只能写在每行元组内
    const nullableBigint = (v: bigint | null) => (v === null ? Prisma.sql`NULL::bigint` : Prisma.sql`${v}::bigint`);
    const recordValues = Prisma.join(
      updates.map(
        (u) =>
          Prisma.sql`(${u.productId}::bigint, ${u.changeQty}::numeric, ${u.afterQty}::numeric, ${u.bizType}::varchar, ${nullableBigint(u.bizId)}, ${nullableBigint(u.operatorId)}, ${u.remark}::varchar)`,
      ),
    );
    await tx.$executeRaw`
      INSERT INTO inventory_records (product_id, change_qty, after_qty, biz_type, biz_id, operator_id, remark)
      VALUES ${recordValues}
    `;
  }

  /**
   * 批量锁定并读取账面数（2026-10-27）：盘点确认需要「先按 id 序锁全部目标行、再在内存里
   * 算差异」，逐行 FOR UPDATE 会让锁的出现顺序跟着数据走。返回 product_id → qty 文本。
   * 只锁已存在的行；未建库存行的商品不出现在结果里（调用方按 0 处理）。
   */
  async lockStockRows(tx: Tx, productIds: ReadonlyArray<number>): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (productIds.length === 0) return result;
    const ids = [...new Set(productIds)].map((id) => BigInt(id)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const idList = Prisma.join(ids.map((id) => Prisma.sql`${id}::bigint`));
    const rows = await tx.$queryRaw<Array<{ product_id: bigint; qty: string }>>`
      SELECT product_id, qty::text AS qty FROM inventories
      WHERE product_id IN (${idList})
      ORDER BY product_id
      FOR UPDATE
    `;
    for (const row of rows) result.set(String(row.product_id), row.qty);
    return result;
  }

  // 期初入库：商品建档时随建档事务一次性写入
  async initStock(
    tx: Tx,
    args: { productId: number; qty: DecInput; operatorId?: number | null },
  ): Promise<void> {
    if (dec(args.qty).isZero()) return;
    await this.changeStock(tx, {
      productId: args.productId,
      changeQty: args.qty,
      bizType: INVENTORY_BIZ_TYPES.INIT,
      operatorId: args.operatorId ?? null,
      remark: '期初',
    });
  }

  /**
   * 商品删除配套：清理零库存的档案行（铁律 7——inventories 表的删除也收口在本服务）。
   * 只删 qty ≤ 0 的行：并发入库使库存转正的行会被跳过，随即商品删除撞 FK 被 guardDb 兜成 409。
   */
  async purgeZeroStock(tx: Tx, productIds: bigint[]): Promise<number> {
    const r = await tx.inventory.deleteMany({
      where: { productId: { in: productIds }, qty: { lte: 0 } },
    });
    return r.count;
  }

  // ---------------- 查询（M5：实时库存 / 出入库流水 / 库存预警） ----------------

  // 实时库存（3.3）：商品 × 库存一行一条，分类连带子级筛选 + 关键词 + 预警/品牌/状态，预警状态随行
  async stockList(query: StockListQuery) {
    let categoryIds: bigint[] | undefined;
    if (query.categoryId != null) {
      const rows = await this.prisma.category.findMany({ select: { id: true, parentId: true } });
      // 多级树：连带全部子孙
      categoryIds = collectDescendantIds(rows, BigInt(query.categoryId));
    }
    // 关键词路径对齐商品列表检索（2026-10-11 用户定稿）：search_text 多词 AND + 词级
    // 相关性排序——名称/编码/规格/品牌/别名/拼音全命中；预警筛选是列间比较（qty vs
    // min/max），Prisma where 表达不了，随关键词一起走 raw 路径；其余保持 id 序 Prisma 路径
    const keyword = query.keyword?.trim() ?? '';
    if (keyword || query.warning) {
      return this.searchStock(query, categoryIds, keyword);
    }
    const where = {
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      ...(query.brandId != null ? { brandId: BigInt(query.brandId) } : {}),
      ...(query.status ? { status: query.status } : {}),
      // 隐藏零库存（qty ≠ 0；无库存行按 0 计同样隐藏；负库存行照常显示——强信号不藏）
      ...(query.hideZero
        ? { OR: [{ inventory: { qty: { gt: 0 } } }, { inventory: { qty: { lt: 0 } } }] }
        : {}),
    };
    const [rows, total, qtyAgg] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: stockInclude,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.product.count({ where }),
      // 顶部汇总条：当前筛选下库存总数量
      this.prisma.inventory.aggregate({ _sum: { qty: true }, where: { product: where } }),
    ]);
    return {
      list: rows.map((p) => this.toStockItem(p)),
      total,
      totals: { totalQty: qtyText(qtyAgg._sum.qty ?? '0') },
    };
  }

  /**
   * 库存关键词/预警搜索（两段式，与商品列表 searchWithOrder 同口径）：raw SQL 圈定 id
   * （splitKeywords 多词 AND 逐词 search_text LIKE——分词已 normalize 无通配符 +
   * relevanceOrderSql 词级相关性；无词时按 id 序与 Prisma 路径同语义）→ findMany 回填。
   * 预警筛选为列间比较（qty vs min/max），LEFT JOIN inventories 后按有效数量（无行按 0）
   * 判，口径与 toStockItem 行内三态同式（负优先，其次低/高，guard qty>=0）；汇总条跟随
   * 筛选（同 where 下 inventories SUM；products 不取别名保证 whereSql 直用）。
   */
  private async searchStock(query: StockListQuery, categoryIds: bigint[] | undefined, keyword: string) {
    const words = keyword ? splitKeywords(keyword) : [];
    // 品牌两段式（方案 A）：先把每个词解析成命中品牌 id，再回商品表单表收口
    const brandIdsByWord = await resolveKeywordBrandIds(this.prisma, words);
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (categoryIds?.length) {
      conditions.push(Prisma.sql`"category_id" IN (${Prisma.join(categoryIds)})`);
    }
    if (query.brandId != null) {
      conditions.push(Prisma.sql`"brand_id" = ${BigInt(query.brandId)}`);
    }
    if (query.status) {
      conditions.push(Prisma.sql`status::text = ${query.status}`);
    }
    if (query.hideZero) {
      conditions.push(Prisma.sql`COALESCE(i.qty, 0) <> 0`);
    }
    for (const w of words) {
      conditions.push(keywordWordSql('products', w, brandIdsByWord.get(w) ?? []));
    }
    if (query.warning) {
      const eff = Prisma.sql`COALESCE(i.qty, 0)`;
      const negative = Prisma.sql`(${eff} < 0)`;
      const low = Prisma.sql`(${eff} >= 0 AND products.min_stock IS NOT NULL AND ${eff} < products.min_stock)`;
      const high = Prisma.sql`(${eff} >= 0 AND products.max_stock IS NOT NULL AND ${eff} > products.max_stock)`;
      conditions.push(
        query.warning === 'negative'
          ? negative
          : query.warning === 'low'
            ? low
            : query.warning === 'high'
              ? high
              : query.warning === 'warned'
                ? Prisma.sql`(${negative} OR ${low} OR ${high})`
                : Prisma.sql`NOT (${negative} OR ${low} OR ${high})`,
      );
    }
    const whereSql = Prisma.join(conditions, ' AND ');
    const likePattern = keyword ? `${keyword.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : '';
    // 预警筛选激活且无关键词时按有效数量升序（最缺的排最上）——库存预警页排序语义平移
    // （2026-10-11 预警页下线收编）；纯关键词走词级相关性；其余按 id 序
    const orderSql = words.length
      ? relevanceOrderSql(keyword, likePattern, words)
      : query.warning
        ? Prisma.sql`COALESCE(i.qty, 0) ASC, products.id`
        : Prisma.sql`id`;

    // 预警条件需要 inventories 列：LEFT JOIN（单库存池 productId 唯一，无扇出）
    const [idRows, countRows, sumRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: bigint }>>`
        SELECT products.id FROM products
        LEFT JOIN inventories i ON i.product_id = products.id
        WHERE ${whereSql}
        ORDER BY ${orderSql}
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
      `,
      this.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS count FROM products
        LEFT JOIN inventories i ON i.product_id = products.id
        WHERE ${whereSql}
      `,
      this.prisma.$queryRaw<Array<{ total: string | null }>>`
        SELECT SUM(i.qty)::text AS total FROM inventories i
        JOIN products ON products.id = i.product_id
        WHERE ${whereSql}
      `,
    ]);

    const ids = idRows.map((r) => r.id);
    const rows = ids.length
      ? await this.prisma.product.findMany({
        where: { id: { in: ids } },
        include: stockInclude,
      })
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      list: ids
        .map((id) => byId.get(id))
        .filter((r) => r != null)
        .map((p) => this.toStockItem(p)),
      total: Number(countRows[0]?.count ?? 0),
      totals: { totalQty: qtyText(sumRows[0]?.total ?? '0') },
    };
  }

  // 实时库存行 DTO：warningType 三态（负库存红优先于低/高），两条查询路径共用
  private toStockItem(p: Prisma.ProductGetPayload<{ include: typeof stockInclude }>) {
    const qty = dec(p.inventory?.qty ?? '0');
    const min = p.minStock != null ? dec(p.minStock) : null;
    const max = p.maxStock != null ? dec(p.maxStock) : null;
    // 预警三态：负库存（红，待补录入库）优先于低/高——账面为负时它是最强信号
    const warningType = qty.lt(0)
      ? 'negative'
      : min != null && qty.lt(min)
        ? 'low'
        : max != null && qty.gt(max)
          ? 'high'
          : null;
    return {
      productId: Number(p.id),
      productCode: p.code,
      productName: p.name,
      spec: p.spec,
      brandName: p.brand?.name ?? null,
      categoryName: p.category?.name ?? null,
      unitName: p.unit?.name ?? null,
      status: p.status,
      qty: qtyText(qty),
      minStock: min != null ? qtyText(min) : null,
      maxStock: max != null ? qtyText(max) : null,
      warningType,
    };
  }

  // 出入库流水（只读，A1 可追溯），支持商品/类型/关键词筛选
  async recordList(query: {
    page: number;
    pageSize: number;
    productId?: number;
    bizType?: string;
    keyword?: string;
  }) {
    if (!query.productId && query.keyword) {
      const kwWhere = {
        product: { OR: [{ name: { contains: query.keyword } }, { code: { contains: query.keyword } }] },
        ...(query.bizType ? { bizType: query.bizType } : {}),
      };
      const [rows, total] = await Promise.all([
        this.prisma.inventoryRecord.findMany({
          where: kwWhere,
          include: {
            product: { select: { code: true, name: true, spec: true } },
            operator: { select: { name: true } },
          },
          orderBy: { id: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        this.prisma.inventoryRecord.count({ where: kwWhere }),
      ]);
      const sourceDocs = await this.enrichSourceDocs(rows);
      return { list: rows.map((r) => this.toRecordDto(r, sourceDocs)), total };
    }
    const where = {
      ...(query.productId != null ? { productId: BigInt(query.productId) } : {}),
      ...(query.bizType ? { bizType: query.bizType } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.inventoryRecord.findMany({
        where,
        include: {
          product: { select: { code: true, name: true, spec: true } },
          operator: { select: { name: true } },
        },
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.inventoryRecord.count({ where }),
    ]);
    const sourceDocs = await this.enrichSourceDocs(rows);
    return { list: rows.map((r) => this.toRecordDto(r, sourceDocs)), total };
  }

  /** 按来源单据批量补单号/客户（2026-10-12 商品流水下钻，智慧记对标；2026-10-22 审计收口
   *  biz_id 多态串单）：
   *  biz_id 是多态引用（无 FK relation），**归属靠 biz_type 单值化**——销售出库/销售冲正 →
   *  销售单（连带客户）；退货/退货冲正 → 退货单；进货入库/进货冲正 → 进货单；盘点 → 盘点单；
   *  期初/调整无单据。本页一次分组五查询，无 N+1。
   *
   *  历史兜底：存量裸 `reverse` 的 biz_id 语义已无法区分（当初没记来源），只能按 remark
   *  （三种冲正文案稳定）反推归属，推不出就返回 null（宁可不显示单号，也不显示错单号）。 */
  private async enrichSourceDocs(rows: Array<{ bizType: string; bizId: bigint | null; remark?: string | null }>) {
    const saleTypes = ['sale_out', 'reverse_sale'];
    const returnTypes = ['sale_return', 'reverse_return'];
    const purchaseTypes = ['purchase_in', 'reverse_purchase'];
    const legacy = rows.filter((r) => r.bizType === 'reverse' && r.bizId != null);

    const saleIds = rows
      .filter((r) => saleTypes.includes(r.bizType) && r.bizId != null)
      .map((r) => r.bizId!);
    const returnIds = rows
      .filter((r) => returnTypes.includes(r.bizType) && r.bizId != null)
      .map((r) => r.bizId!);
    const stocktakeIds = rows
      .filter((r) => r.bizType === 'stocktake' && r.bizId != null)
      .map((r) => r.bizId!);
    const purchaseIds = rows
      .filter((r) => purchaseTypes.includes(r.bizType) && r.bizId != null)
      .map((r) => r.bizId!);

    const [sales, returns, stocktakings, purchases] = await Promise.all([
      saleIds.length
        ? this.prisma.salesOrder.findMany({
            where: { id: { in: saleIds } },
            select: { id: true, orderNo: true, customer: { select: { name: true } } },
          })
        : [],
      returnIds.length
        ? this.prisma.saleReturnOrder.findMany({
            where: { id: { in: returnIds } },
            select: { id: true, returnNo: true, customer: { select: { name: true } } },
          })
        : [],
      stocktakeIds.length
        ? this.prisma.stocktaking.findMany({ where: { id: { in: stocktakeIds } }, select: { id: true, stocktakeNo: true } })
        : [],
      purchaseIds.length
        ? this.prisma.purchaseOrder.findMany({ where: { id: { in: purchaseIds } }, select: { id: true, orderNo: true } })
        : [],
    ]);

    // 存量 reverse 的归属反推（按 remark → 目标表 ID 集），与上面四组一起批量查
    const legacyBy = (kw: string) => legacy.filter((r) => (r.remark ?? '').includes(kw)).map((r) => r.bizId!);
    const legacySaleIds = legacyBy('销售单');
    const legacyReturnIds = legacyBy('退货');
    const legacyPurchaseIds = legacyBy('进货单');
    const [legacySales, legacyReturns, legacyPurchases] = await Promise.all([
      legacySaleIds.length
        ? this.prisma.salesOrder.findMany({
            where: { id: { in: legacySaleIds } },
            select: { id: true, orderNo: true, customer: { select: { name: true } } },
          })
        : [],
      legacyReturnIds.length
        ? this.prisma.saleReturnOrder.findMany({
            where: { id: { in: legacyReturnIds } },
            select: { id: true, returnNo: true, customer: { select: { name: true } } },
          })
        : [],
      legacyPurchaseIds.length
        ? this.prisma.purchaseOrder.findMany({
            where: { id: { in: legacyPurchaseIds } },
            select: { id: true, orderNo: true },
          })
        : [],
    ]);

    const merge = <T extends { id: bigint }>(...lists: T[][]) =>
      new Map(lists.flat().map((x) => [String(x.id), x]));
    return {
      // 注意：存量裸 reverse **不能**与 sale_out 共用这张 map——它的 biz_id 与销售单 id
      // 空间重叠，混用会让「退货冲正」显示成同号销售单（实测 XS20261011-0001）。
      // 所以裸 reverse 单独一张表，只由 remark 反推填充；反推不到就是查不到 → 单号留空。
      sales: new Map(sales.map((s) => [String(s.id), s])),
      returns: new Map(returns.map((r) => [String(r.id), r])),
      stocktakings: new Map(stocktakings.map((s) => [String(s.id), s])),
      purchases: new Map(purchases.map((p) => [String(p.id), p])),
      legacySales: merge(legacySales),
      legacyReturns: merge(legacyReturns),
      legacyPurchases: merge(legacyPurchases),
    };
  }

  private toRecordDto(
    r: Prisma.InventoryRecordGetPayload<{
      include: { product: { select: { code: true, name: true, spec: true } }; operator: { select: { name: true } } };
    }>,
    sourceDocs: {
      sales: Map<string, { orderNo: string; customer: { name: string } | null }>;
      returns: Map<string, { returnNo: string; customer: { name: string } | null }>;
      stocktakings: Map<string, { stocktakeNo: string }>;
      purchases: Map<string, { orderNo: string }>;
      // 存量裸 reverse 专用：按 remark 反推出的归属（与上面四张表严格隔离）
      legacySales: Map<string, { orderNo: string; customer: { name: string } | null }>;
      legacyReturns: Map<string, { returnNo: string; customer: { name: string } | null }>;
      legacyPurchases: Map<string, { orderNo: string }>;
    },
  ) {
    // 归属按 biz_type 单值化（2026-10-22 审计）。
    // 存量裸 reverse：先按 remark 反推（销售/退货/进货各查各表），推不出就 null——
    // 宁可空着，也绝不跨表回退（跨表必然在 id 撞车时显示错单号）。
    const legacy = r.bizType === 'reverse' && r.bizId != null ? String(r.bizId) : null;
    const sale =
      r.bizId != null && ['sale_out', 'reverse_sale'].includes(r.bizType)
        ? sourceDocs.sales.get(String(r.bizId))
        : legacy != null
          ? sourceDocs.legacySales.get(legacy)
          : undefined;
    const returnOrder =
      r.bizId != null && ['sale_return', 'reverse_return'].includes(r.bizType)
        ? sourceDocs.returns.get(String(r.bizId))
        : legacy != null
          ? sourceDocs.legacyReturns.get(legacy)
          : undefined;
    const stocktake = r.bizType === 'stocktake' && r.bizId != null ? sourceDocs.stocktakings.get(String(r.bizId)) : undefined;
    const purchase =
      r.bizId != null && ['purchase_in', 'reverse_purchase'].includes(r.bizType)
        ? sourceDocs.purchases.get(String(r.bizId))
        : legacy != null
          ? sourceDocs.legacyPurchases.get(legacy)
          : undefined;
    return {
      id: Number(r.id),
      productCode: r.product.code,
      productName: r.product.name,
      spec: r.product.spec ?? null,
      changeQty: qtyText(r.changeQty),
      afterQty: qtyText(r.afterQty),
      bizType: r.bizType,
      bizTypeName: INVENTORY_BIZ_TYPE_NAMES[r.bizType as keyof typeof INVENTORY_BIZ_TYPE_NAMES] ?? r.bizType,
      bizId: r.bizId != null ? Number(r.bizId) : null,
      orderNo: sale?.orderNo ?? returnOrder?.returnNo ?? stocktake?.stocktakeNo ?? purchase?.orderNo ?? null,
      customerName: sale?.customer?.name ?? returnOrder?.customer?.name ?? null,
      remark: r.remark,
      operatorName: r.operator?.name ?? null,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
