import { Injectable } from '@nestjs/common';
import { INVENTORY_BIZ_TYPES, INVENTORY_BIZ_TYPE_NAMES } from '@butler/api-contracts';
import type { InventoryBizType, StockListQuery } from '@butler/api-contracts';
import type Decimal from 'decimal.js';
import { Prisma } from '../../generated/prisma-client/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { formatDateTime } from '../../common/utils/date.js';
import { add, dec, moneyText, qtyText, type DecInput } from '../../common/utils/money.js';
import { collectDescendantIds } from '../../common/utils/category-descendants.js';
import { splitKeywords } from '../../common/utils/search-text.js';
// 跨模块纯函数引用（无 DI 依赖）：库存关键词检索与商品列表共用同一颗排序引擎
import { relevanceOrderSql } from '../product/product-search-rank.js';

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

/** 交互式事务客户端：调用方在自己的 $transaction 内传入 */
type Tx = Prisma.TransactionClient;

/** 实时库存行 include（关键词/非关键词两条查询路径共用，toStockItem 载荷契约） */
const stockInclude = {
  category: { select: { name: true } },
  brand: { select: { name: true } },
  unit: { select: { name: true } },
  inventory: { select: { qty: true } },
} as const;

export interface StockChangeInput {
  productId: number;
  /** 变动数量：＋入库 / －出库（支持小数，DECIMAL(12,2)；接受 Decimal/string/number） */
  changeQty: DecInput;
  bizType: InventoryBizType;
  /** 来源单据 id（期初可空） */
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

    // 行锁读取当前库存；行不存在（期初首入）则补建一行 qty=0 再继续
    const rows = await tx.$queryRaw<Array<{ id: bigint; qty: string }>>`
      SELECT id, qty::text AS qty FROM inventories WHERE product_id = ${productId} FOR UPDATE
    `;
    let inventoryId: bigint;
    let currentQty: Decimal;
    if (rows.length === 0) {
      const created = await tx.inventory.create({
        data: { productId, qty: '0.00' },
        select: { id: true, qty: true },
      });
      inventoryId = created.id;
      currentQty = dec('0');
    } else {
      inventoryId = rows[0].id;
      currentQty = dec(rows[0].qty);
    }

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

  /** 期初入库：商品建档时随建档事务一次性写入 */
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

  /** 实时库存（3.4）：商品 × 库存一行一条，分类连带子级筛选 + 关键词 + 预警/品牌/状态，预警状态随行 */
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
    for (const w of words) {
      conditions.push(Prisma.sql`search_text LIKE ${`%${w}%`}`);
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
              : Prisma.sql`NOT (${negative} OR ${low} OR ${high})`,
      );
    }
    const whereSql = Prisma.join(conditions, ' AND ');
    const likePattern = keyword ? `${keyword.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : '';
    const orderSql = words.length
      ? relevanceOrderSql(keyword, likePattern, words)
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

  /** 实时库存行 DTO：warningType 三态（负库存红优先于低/高），两条查询路径共用 */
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

  /** 出入库流水（只读，A1 可追溯），支持商品/类型/关键词筛选 */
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
      return { list: rows.map((r) => this.toRecordDto(r)), total };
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
    return { list: rows.map((r) => this.toRecordDto(r)), total };
  }

  private toRecordDto(r: Prisma.InventoryRecordGetPayload<{
    include: { product: { select: { code: true, name: true, spec: true } }; operator: { select: { name: true } } };
  }>) {
    return {
      id: Number(r.id),
      productCode: r.product.code,
      productName: r.product.name,
      spec: r.product.spec ?? null,
      changeQty: qtyText(r.changeQty),
      afterQty: qtyText(r.afterQty),
      bizType: r.bizType,
      bizTypeName: INVENTORY_BIZ_TYPE_NAMES[r.bizType as keyof typeof INVENTORY_BIZ_TYPE_NAMES] ?? r.bizType,
      remark: r.remark,
      operatorName: r.operator?.name ?? null,
      createdAt: formatDateTime(r.createdAt),
    };
  }

  /** 库存预警（3.4）：negative=负库存（红，待补录入库，2026-10-06）/ low=低于下限（红，该进货）/ high=高于上限（黄，积压） */
  async warningList(kind: 'negative' | 'low' | 'high' | undefined) {
    // 负库存不受阈值门槛——未设阈值的商品账面为负同样要进预警清单
    const products = await this.prisma.product.findMany({
      where: {
        status: 'enabled',
        OR: [{ minStock: { not: null } }, { maxStock: { not: null } }, { inventory: { qty: { lt: 0 } } }],
      },
      include: { inventory: { select: { qty: true } } },
    });
    const out: Array<{
      productId: number;
      productCode: string;
      productName: string;
      spec: string | null;
      qty: string;
      minStock: string;
      maxStock: string | null;
      warningType: 'negative' | 'low' | 'high';
    }> = [];
    for (const p of products) {
      const qty = dec(p.inventory?.qty ?? '0');
      const min = p.minStock != null ? dec(p.minStock) : null;
      const max = p.maxStock != null ? dec(p.maxStock) : null;
      const base = {
        productId: Number(p.id),
        productCode: p.code,
        productName: p.name,
        spec: p.spec,
        qty: qtyText(qty),
      };
      if (qty.lt(0)) {
        out.push({
          ...base,
          minStock: min != null ? qtyText(min) : '0.00',
          maxStock: max != null ? qtyText(max) : null,
          warningType: 'negative',
        });
      } else if (min != null && qty.lt(min)) {
        out.push({
          ...base,
          minStock: qtyText(min),
          maxStock: max != null ? qtyText(max) : null,
          warningType: 'low',
        });
      } else if (max != null && qty.gt(max)) {
        out.push({
          ...base,
          minStock: min != null ? qtyText(min) : '0.00',
          maxStock: qtyText(max),
          warningType: 'high',
        });
      }
    }
    const filtered = kind ? out.filter((w) => w.warningType === kind) : out;
    filtered.sort((a, b) => dec(a.qty).cmp(dec(b.qty)));
    return { list: filtered };
  }
}
