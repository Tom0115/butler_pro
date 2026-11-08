import { Injectable } from '@nestjs/common';
import { ERR, INVENTORY_BIZ_TYPES, INVENTORY_BIZ_TYPE_NAMES, PRODUCT_STATUS } from '@butler/api-contracts';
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

import { relevanceOrderSql } from '../../product/item/product-shared.js';

type Tx = Prisma.TransactionClient;

const SALE_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.SALE_OUT, INVENTORY_BIZ_TYPES.REVERSE_SALE];
const RETURN_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.SALE_RETURN, INVENTORY_BIZ_TYPES.REVERSE_RETURN];
const PURCHASE_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.PURCHASE_IN, INVENTORY_BIZ_TYPES.REVERSE_PURCHASE];

const stockInclude = {
  category: { select: { name: true } },
  brand: { select: { name: true } },
  unit: { select: { name: true } },
  inventory: { select: { qty: true } },
} as const;

export interface StockChangeInput {
  productId: number;

  changeQty: DecInput;
  bizType: InventoryBizType;
  bizId?: number | null;
  operatorId?: number | null;
  remark?: string | null;
}

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async changeStock(tx: Tx, input: StockChangeInput): Promise<{ afterQty: string }> {
    const { id: inventoryId, qty } = await this.lockStockRow(tx, BigInt(input.productId));
    const currentQty: Decimal = dec(qty);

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

  async lockStockRow(
    tx: Tx,
    productId: bigint,
    opts: { ensure?: boolean } = {},
  ): Promise<{ id: bigint; qty: string }> {
    if (opts.ensure !== false) {
      await tx.$executeRaw`
        INSERT INTO inventories (product_id, qty, updated_at)
        VALUES (${productId}, 0, now())
        ON CONFLICT (product_id) DO NOTHING
      `;
    }
    const rows = await tx.$queryRaw<Array<{ id: bigint; qty: string }>>`
      SELECT id, qty::text AS qty FROM inventories WHERE product_id = ${productId} FOR UPDATE
    `;
    const row = rows[0];
    if (!row) {
      if (opts.ensure === false) return { id: 0n, qty: '0' };
      throw new BizException(
        ERR.SYSTEM.DATA_CONFLICT,
        '库存档案行状态异常，请刷新后重试；持续出现请联系管理员',
      );
    }
    return row;
  }

  async changeStockBatch(tx: Tx, inputs: ReadonlyArray<StockChangeInput>): Promise<void> {
    if (inputs.length === 0) return;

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

    const idValues = Prisma.join(productIds.map((id) => Prisma.sql`(${id}::bigint)`));
    await tx.$executeRaw`
      INSERT INTO inventories (product_id, qty, updated_at)
      SELECT v.product_id, 0, now() FROM (VALUES ${idValues}) AS v(product_id)
      ON CONFLICT (product_id) DO NOTHING
    `;

    const idList = Prisma.join(productIds.map((id) => Prisma.sql`${id}::bigint`));
    const rows = await tx.$queryRaw<Array<{ id: bigint; product_id: bigint; qty: string }>>`
      SELECT id, product_id, qty::text AS qty FROM inventories
      WHERE product_id IN (${idList})
      ORDER BY product_id
      FOR UPDATE
    `;
    if (rows.length !== productIds.length) {

      throw new BizException(
        ERR.SYSTEM.DATA_CONFLICT,
        '部分商品的库存档案已被删除，本次库存变更未执行，请刷新后重试',
      );
    }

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

    const qtyValues = Prisma.join(
      updates.map((u) => Prisma.sql`(${u.id}::bigint, ${u.afterQty}::numeric)`),
    );
    await tx.$executeRaw`
      UPDATE inventories AS i SET qty = v.qty, updated_at = now()
      FROM (VALUES ${qtyValues}) AS v(id, qty)
      WHERE i.id = v.id
    `;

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

  async initStock(
    tx: Tx,
    args: { productId: number; qty: DecInput; operatorId?: number | null },
  ): Promise<void> {
    const qty = dec(args.qty);
    if (qty.isZero()) return;
    const changeQty = qtyText(qty);

    const rows = await tx.$queryRaw<Array<{ qty: string }>>`
      INSERT INTO inventories (product_id, qty, updated_at)
      VALUES (${BigInt(args.productId)}::bigint, ${changeQty}::numeric, now())
      ON CONFLICT (product_id) DO UPDATE
        SET qty = inventories.qty + EXCLUDED.qty, updated_at = now()
      RETURNING qty::text AS qty
    `;
    const afterQty = rows[0]?.qty;
    if (afterQty == null) {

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

  async purgeZeroStock(tx: Tx, productIds: bigint[]): Promise<number> {
    const r = await tx.inventory.deleteMany({
      where: { productId: { in: productIds }, qty: { equals: 0 } },
    });
    return r.count;
  }

  async stockList(query: StockListQuery) {
    let categoryIds: bigint[] | undefined;
    if (query.categoryId != null) {

      categoryIds = await loadCategorySubtreeIds(this.prisma, BigInt(query.categoryId));
    }

    const keyword = query.keyword?.trim() ?? '';
    if (keyword || query.warning) {
      return this.searchStock(query, categoryIds, keyword);
    }
    const where = {
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      ...(query.brandId != null ? { brandId: BigInt(query.brandId) } : {}),
      ...(query.status ? { status: query.status } : {}),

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

      this.prisma.inventory.aggregate({ _sum: { qty: true }, where: { product: where } }),
    ]);
    return {
      list: rows.map((p) => this.toStockItem(p)),
      total,
      totals: { totalQty: qtyText(qtyAgg._sum.qty ?? '0') },
    };
  }

  private async searchStock(query: StockListQuery, categoryIds: bigint[] | undefined, keyword: string) {
    if (!keyword) return this.stockPage(query, categoryIds, '', []);
    const plan = planKeyword(keyword);
    if (plan.precise.length > 0) {
      const precise = await this.stockPage(query, categoryIds, keyword, plan.precise);
      if (precise.total > 0) return precise;

      if (plan.fallback.length === 0) return precise;
    }
    return this.stockPage(query, categoryIds, keyword, plan.fallback);
  }

  private async stockPage(
    query: StockListQuery,
    categoryIds: bigint[] | undefined,
    keyword: string,
    units: KeywordUnit[],
  ) {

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

    const likePattern = keyword ? `${escapeLikePattern(keyword)}%` : '';

    const orderSql = words.length
      ? relevanceOrderSql(keyword, likePattern, words)
      : query.warning
        ? Prisma.sql`COALESCE(i.qty, 0) ASC, products.id`
        : Prisma.sql`id`;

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

  private toStockItem(p: Prisma.ProductGetPayload<{ include: typeof stockInclude }>) {
    const qty = dec(p.inventory?.qty ?? '0');
    const min = p.minStock != null ? dec(p.minStock) : null;
    const max = p.maxStock != null ? dec(p.maxStock) : null;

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

  async stockWarningCount(): Promise<{ count: number }> {
    const products = await this.prisma.product.findMany({
      where: {
        status: PRODUCT_STATUS.ENABLED,
        OR: [{ minStock: { not: null } }, { maxStock: { not: null } }],
      },
      include: { inventory: { select: { qty: true } } },
    });
    const count = products.filter((p) => {
      const qty = dec(p.inventory?.qty ?? '0');
      const min = p.minStock != null ? dec(p.minStock) : null;
      const max = p.maxStock != null ? dec(p.maxStock) : null;
      return (min != null && qty.lt(min)) || (max != null && qty.gt(max));
    }).length;
    return { count };
  }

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
