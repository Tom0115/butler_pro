import { Injectable } from '@nestjs/common';
import { ERR, INVENTORY_BIZ_TYPES, INVENTORY_BIZ_TYPE_NAMES } from '@butler/api-contracts';
import type { InventoryBizType, StockListQuery } from '@butler/api-contracts';
import type Decimal from 'decimal.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { add, dec, moneyText, qtyText, type DecInput } from '../../../common/utils/money.js';
import { loadCategorySubtreeIds } from '../../../common/utils/category-subtree.js';
import { splitKeywords } from '../../../common/utils/search-text.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import {
  type KeywordUnit,
  phraseMatchSql,
  planKeyword,
  resolveKeywordBrandIds,
  unitNeedles,
} from '../../../common/utils/brand-keyword.js';
// 跨模块纯函数引用（无 DI 依赖）：库存关键词检索与商品列表共用同一颗排序引擎
import { relevanceOrderSql } from '../../product/item/product-search-rank.js';

// 库存服务——全系统库存唯一写入入口（铁律 7 / 规则 B1）：事务内 SELECT ... FOR UPDATE 锁 inventories 行 → 更新库存 → 写 inventory_records 流水 → 提交，任一步失败整体回滚；其他模块（采购/销售/盘点/冲正）一律通过本服务变更库存，禁止直写 inventories；数量走 money.md string 模式（changeQty 接受 DecInput，锁内读数与落库全程 canonical 文本）；负库存允许（撤销 v1 禁止超卖）——库存是台账非实物计数，负数 = 实物已出、账未入（先卖后补采/漏入库），是「待补录入库」的运营信号不是数据错误，流水/预警如实呈现，补采购入库即回正。

// 交互式事务客户端：调用方在自己的 $transaction 内传入
type Tx = Prisma.TransactionClient;

// 业务类型分组：一律从 INVENTORY_BIZ_TYPES 常量派生，禁止裸字面量；护栏见 biz-type-single-source.test.ts（防「改枚举漏改一处」的静默错）。
const SALE_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.SALE_OUT, INVENTORY_BIZ_TYPES.REVERSE_SALE];
const RETURN_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.SALE_RETURN, INVENTORY_BIZ_TYPES.REVERSE_RETURN];
const PURCHASE_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.PURCHASE_IN, INVENTORY_BIZ_TYPES.REVERSE_PURCHASE];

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

  // 库存变更（唯一入口）：调用方负责把本方法放进自己的业务事务（await this.prisma.$transaction(async (tx) => { ... changeStock(tx, {...}) })）；行锁保证同一商品的并发变动串行化，after_qty 由锁内读数推导（规则 A1 恒等式）。
  async changeStock(tx: Tx, input: StockChangeInput): Promise<{ afterQty: string }> {
    const { id: inventoryId, qty } = await this.lockStockRow(tx, BigInt(input.productId));
    const currentQty: Decimal = dec(qty);

    // 锁内读数推导 after_qty（规则 A1 恒等式），Decimal 运算杜绝浮点尾差；负数照记（负库存放开），不拦截不归零，台账如实
    const after = add(currentQty, input.changeQty);

    await tx.inventory.update({
      where: { id: inventoryId },
      data: { qty: moneyText(after) },
    });
    await tx.inventoryRecord.create({
      data: {
        productId: BigInt(input.productId),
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

  // 单商品库存行的唯一锁协议（changeStock 与「先判有没有库存再写」的商品侧路径共用一份实现）：
  // 先原子 upsert 占位（ON CONFLICT DO NOTHING——旧实现「SELECT ... FOR UPDATE 查不到 → create」在没有行时锁不到任何东西，
  // 两个并发事务双双走到 create，后者撞 inventories_product_id_key 23505，一个合法业务因唯一键报错失败），再 FOR UPDATE 读锁内数。
  // 商品换单位/删除必须在本事务里调它：事务外 count(库存) 是 check-then-act，检查通过到提交之间并发的出入库/开单照样写进去（2026-11-04）。
  // 副作用只对「从没有过库存行」的商品生效：检查通过时会留下一条 qty=0 的档案行（与 changeStock 首笔变动建的行同形，读侧一律 qty ?? 0）。
  async lockStockRow(tx: Tx, productId: bigint): Promise<{ id: bigint; qty: string }> {
    await tx.$executeRaw`
      INSERT INTO inventories (product_id, qty, updated_at)
      VALUES (${productId}, 0, now())
      ON CONFLICT (product_id) DO NOTHING
    `;
    const rows = await tx.$queryRaw<Array<{ id: bigint; qty: string }>>`
      SELECT id, qty::text AS qty FROM inventories WHERE product_id = ${productId} FOR UPDATE
    `;
    const row = rows[0];
    if (!row) {
      // upsert 之后不可能为空；显式失败而不是静默用 0 继续（否则 after_qty 透支台账）。
      // 用业务错误码而不是裸 Error：裸抛会落成 500「系统繁忙」，看不出是数据不一致（F7）
      throw new BizException(
        ERR.SYSTEM.DATA_CONFLICT,
        '库存档案行状态异常，请刷新后重试；持续出现请联系管理员',
      );
    }
    return row;
  }

  // 批量库存变更：语义与 changeStock 完全等价（锁内读账面 → 锁内算 after → 锁内写回 + 写流水，A1 恒等式不变），但把「每商品 4 条语句」压成「固定 4 条语句」；盘点确认是唯一会一次改上千行的业务，逐行 changeStock 每行约 3~9ms（实测 300 行 2839ms、1200 行撞 Prisma 交互事务默认 5s → P2028 回滚），商品上千必然盘不完就超时，批量后耗时与行数基本无关；加锁按 product_id 升序，与采购/销售退货/盘点确认同一口径（防成环死锁）；同商品多笔变更合并成一条净额流水，盘点场景每商品至多一行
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
      // 补齐后行数必须一致；少行说明商品被并发删除，显式失败而不是静默少调（F7：裸 Error 会落 500）
      throw new BizException(
        ERR.SYSTEM.DATA_CONFLICT,
        '部分商品的库存档案已被删除，本次库存变更未执行，请刷新后重试',
      );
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

    // 一条语句写全部流水（inventory_records 只增不改，规则 B4）；坑 ㊸：PG 的 VALUES 列别名不接受类型标注，cast 只能写在每行元组内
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

  // 批量锁定并读取账面数：盘点确认要「先按 id 序锁全部目标行、再在内存里算差异」，逐行 FOR UPDATE 会让锁的出现顺序跟着数据走；返回 product_id → qty 文本，只锁已存在的行，未建库存行的商品不出现在结果里（调用方按 0 处理）
  // 入参同时收 number 与 bigint：商品域内部以 bigint 为主键，转 Number 再转回来在 id > 2^53 时会静默丢精度（当前不可达，但没必要留这个转换）
  async lockStockRows(tx: Tx, productIds: ReadonlyArray<number | bigint>): Promise<Map<string, string>> {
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

  // 期初入库：商品建档时随建档事务一次性写入（2026-11-02 快路径）。
  // 建档的商品是同一事务里刚 INSERT 出来的——库存行不可能存在、也没有任何并发读者，所以不必走
  // changeStock 的「占位 → FOR UPDATE 读 → 内存算 → 回写」四步：一条原子 upsert 让数据库自己
  // 算出 after_qty（A1 恒等式仍成立：值在 SQL 里算，不落应用内存），再写一条流水。4 次往返 → 2 次。
  // 仅限建档用（新商品、无并发）；已有商品的一切变动仍走 changeStock / changeStockBatch。
  async initStock(
    tx: Tx,
    args: { productId: number; qty: DecInput; operatorId?: number | null },
  ): Promise<void> {
    if (dec(args.qty).isZero()) return;
    const changeQty = qtyText(args.qty);
    // ON CONFLICT 分支处理「重放」（正常不会命中，撞上时按净额累加而不是覆盖）
    const rows = await tx.$queryRaw<Array<{ qty: string }>>`
      INSERT INTO inventories (product_id, qty, updated_at)
      VALUES (${BigInt(args.productId)}::bigint, ${changeQty}::numeric, now())
      ON CONFLICT (product_id) DO UPDATE
        SET qty = inventories.qty + EXCLUDED.qty, updated_at = now()
      RETURNING qty::text AS qty
    `;
    const afterQty = rows[0]?.qty;
    if (afterQty == null) {
      // upsert 之后不可能为空；显式失败而不是静默用 0 继续（否则 after_qty 透支台账）
      throw new Error(`期初入库未返回库存行（product_id=${args.productId}）`);
    }
    await tx.inventoryRecord.create({
      data: {
        productId: BigInt(args.productId),
        changeQty,
        afterQty,
        bizType: INVENTORY_BIZ_TYPES.INIT,
        bizId: null,
        operatorId: args.operatorId != null ? BigInt(args.operatorId) : null,
        remark: '期初',
      },
    });
  }

  // 商品删除配套：清理零库存的档案行（铁律 7——inventories 表的删除也收口在本服务）；只删 qty = 0 的行——
  // 并发入库使库存转正的行会被跳过（随即商品删除撞 FK 被 guardDb 兜成 409）；负库存行同样跳过（哪怕它是脏数据），
  // 让删除失败而不是把一条负库存记录连行抹掉（恒等式要留痕，口径与预检的「非零即拦」一致）
  async purgeZeroStock(tx: Tx, productIds: bigint[]): Promise<number> {
    const r = await tx.inventory.deleteMany({
      where: { productId: { in: productIds }, qty: { equals: 0 } },
    });
    return r.count;
  }

  // ---------------- 查询（M5：实时库存 / 出入库流水 / 库存预警） ----------------

  // 实时库存（3.3）：商品 × 库存一行一条，分类连带子级筛选 + 关键词 + 预警/品牌/状态，预警状态随行
  async stockList(query: StockListQuery) {
    let categoryIds: bigint[] | undefined;
    if (query.categoryId != null) {
      // 多级树：连带全部子孙（读一次全量边 + 内存展开，见 loadCategorySubtreeIds）
      categoryIds = await loadCategorySubtreeIds(this.prisma, BigInt(query.categoryId));
    }
    // 关键词路径对齐商品列表检索：search_text 多词 AND + 词级相关性排序（名称/编码/规格/品牌/别名/拼音全命中）；预警筛选是列间比较（qty vs min/max），Prisma where 表达不了，随关键词一起走 raw 路径，其余保持 id 序走 Prisma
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

  // 库存关键词/预警搜索（两阶段，与商品/销售/退货同一口径）：先按「段」精确匹配（k-1 只认 %k-1% / %k1%），精确阶段零命中才退回空格分词多词 AND；raw SQL 圈定 id（search_text LIKE 吃 trgm GIN + relevanceOrderSql 词级相关性，无词时按 id 序与 Prisma 路径同语义）→ findMany 回填；预警筛选是列间比较（qty vs min/max），LEFT JOIN inventories 后按有效数量（无行按 0）判，口径与 toStockItem 行内三态同式（负优先，其次低/高，guard qty>=0）；汇总条跟随筛选（同 where 下 inventories SUM）
  private async searchStock(query: StockListQuery, categoryIds: bigint[] | undefined, keyword: string) {
    if (!keyword) return this.stockPage(query, categoryIds, '', []);
    const plan = planKeyword(keyword);
    if (plan.precise.length > 0) {
      const precise = await this.stockPage(query, categoryIds, keyword, plan.precise);
      if (precise.total > 0) return precise;
      // 分词后为空（纯符号输入）：回退阶段无词可匹配，放行等于"不过滤"（2026-11-01 统一口径）。
      if (plan.fallback.length === 0) return precise;
    }
    return this.stockPage(query, categoryIds, keyword, plan.fallback);
  }

  // 按匹配单元取一页库存：单元 = 精确阶段的一段或回退阶段的一个词（构造见 brand-keyword）
  private async stockPage(
    query: StockListQuery,
    categoryIds: bigint[] | undefined,
    keyword: string,
    units: KeywordUnit[],
  ) {
    // 品牌两段式（方案 A）：先把全部 needle 解析成 needle→brandIds，再回商品表单表收口
    const brandIdsByNeedle = await resolveKeywordBrandIds(this.prisma, units.flatMap(unitNeedles));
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
    for (const unit of units) {
      const brandIds = [...new Set(unitNeedles(unit).flatMap((n) => brandIdsByNeedle.get(n) ?? []))];
      conditions.push(phraseMatchSql('products', unit, brandIds));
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
    const words = splitKeywords(keyword);
    // 通配符必须转义：`50%` 是商品名不是模式（原先这里把字符替换成字面量 `${ch}`，等于没转义）。
    const likePattern = keyword ? `${escapeLikePattern(keyword)}%` : '';
    // 预警筛选激活且无关键词时按有效数量升序（最缺的排最上，库存预警页排序语义平移）；纯关键词走词级相关性；其余按 id 序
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

  // 按来源单据批量补单号/客户（商品流水下钻）：biz_id 是多态引用（无 FK relation），归属靠 biz_type 单值化——销售出库/销售冲正 → 销售单（连带客户），退货/退货冲正 → 退货单，进货入库/进货冲正 → 进货单，盘点 → 盘点单，期初/调整无单据；本页一次分组四查询，无 N+1
  private async enrichSourceDocs(rows: Array<{ bizType: string; bizId: bigint | null }>) {
    const saleTypes = SALE_BIZ_TYPES;
    const returnTypes = RETURN_BIZ_TYPES;
    const purchaseTypes = PURCHASE_BIZ_TYPES;

    const saleIds = rows
      .filter((r) => saleTypes.includes(r.bizType) && r.bizId != null)
      .map((r) => r.bizId!);
    const returnIds = rows
      .filter((r) => returnTypes.includes(r.bizType) && r.bizId != null)
      .map((r) => r.bizId!);
    const stocktakeIds = rows
      .filter((r) => r.bizType === INVENTORY_BIZ_TYPES.STOCKTAKE && r.bizId != null)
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

    return {
      sales: new Map(sales.map((s) => [String(s.id), s])),
      returns: new Map(returns.map((r) => [String(r.id), r])),
      stocktakings: new Map(stocktakings.map((s) => [String(s.id), s])),
      purchases: new Map(purchases.map((p) => [String(p.id), p])),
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
    },
  ) {
    // 归属按 biz_type 单值化（2026-10-22 审计）。
    const sale =
      r.bizId != null && SALE_BIZ_TYPES.includes(r.bizType)
        ? sourceDocs.sales.get(String(r.bizId))
        : undefined;
    const returnOrder =
      r.bizId != null && RETURN_BIZ_TYPES.includes(r.bizType)
        ? sourceDocs.returns.get(String(r.bizId))
        : undefined;
    const stocktake =
      r.bizType === INVENTORY_BIZ_TYPES.STOCKTAKE && r.bizId != null
        ? sourceDocs.stocktakings.get(String(r.bizId))
        : undefined;
    const purchase =
      r.bizId != null && PURCHASE_BIZ_TYPES.includes(r.bizType)
        ? sourceDocs.purchases.get(String(r.bizId))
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
