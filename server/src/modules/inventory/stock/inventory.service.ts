import { Injectable } from '@nestjs/common';
import { ERR, INVENTORY_BIZ_TYPES, INVENTORY_BIZ_TYPE_NAMES, PRODUCT_STATUS } from '@butler/api-contracts';
import type { InventoryBizType, StockListQuery } from '@butler/api-contracts';
import type Decimal from 'decimal.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { add, dec, moneyText, qtyText, type DecInput } from '../../../common/utils/money.js';
import { toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import { loadCategorySubtreeIds } from '../../../common/utils/category-subtree.js';
import { splitKeywords, planKeyword, unitNeedles, buildSearchForms, type KeywordUnit } from '../../../common/utils/search-text.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import {
  phraseMatchSql,
  resolveKeywordBrandIds,
} from '../../../common/utils/brand-keyword.js';

import { relevanceOrderSql } from '../../product/item/product-rank-sql.js';

type Tx = Prisma.TransactionClient;

const SALE_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.SALE_OUT, INVENTORY_BIZ_TYPES.REVERSE_SALE];
const RETURN_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.SALE_RETURN, INVENTORY_BIZ_TYPES.REVERSE_RETURN];
const PURCHASE_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.PURCHASE_IN, INVENTORY_BIZ_TYPES.REVERSE_PURCHASE];

type StockPageRawRow = {
  id: bigint | null;
  code: string | null;
  name: string | null;
  spec: string | null;
  status: string | null;
  minStock: string | null;
  maxStock: string | null;
  categoryName: string | null;
  brandName: string | null;
  unitName: string | null;
  qty: string | null;
  totalCount: bigint | number;
  totalQty: string | null;
};

type InventoryRecordPageRaw = {
  id: bigint | null;
  productCode: string | null;
  productName: string | null;
  spec: string | null;
  changeQty: string | null;
  afterQty: string | null;
  bizType: string | null;
  bizId: bigint | null;
  remark: string | null;
  operatorName: string | null;
  createdAt: Date | null;
  saleOrderNo: string | null;
  saleCustomerName: string | null;
  returnNo: string | null;
  returnCustomerName: string | null;
  purchaseOrderNo: string | null;
  totalCount: bigint | number;
};

export interface StockChangeInput {
  productId: bigint;

  changeQty: DecInput;
  bizType: InventoryBizType;
  bizId?: bigint | null;
  operatorId?: bigint | null;
  remark?: string | null;
}

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async changeStock(tx: Tx, input: StockChangeInput): Promise<{ beforeQty: string; afterQty: string }> {
    const { id: inventoryId, qty } = await this.lockStockRow(tx, input.productId);
    const currentQty: Decimal = dec(qty);

    const after = add(currentQty, input.changeQty);

    await tx.inventory.update({
      where: { id: inventoryId },
      data: { qty: moneyText(after) },
    });
    await tx.inventoryRecord.create({
      data: {
        productId: input.productId,
        changeQty: qtyText(input.changeQty),
        afterQty: qtyText(after),
        bizType: input.bizType,
        bizId: input.bizId ?? null,
        operatorId: input.operatorId ?? null,
        remark: input.remark ?? null,
      },
    });
    return { beforeQty: qtyText(currentQty), afterQty: qtyText(after) };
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
    args: { productId: bigint; qty: DecInput; operatorId?: bigint | null },
  ): Promise<void> {
    const qty = dec(args.qty);
    if (qty.isZero()) return;
    const changeQty = qtyText(qty);

    const rows = await tx.$queryRaw<Array<{ qty: string }>>`
      INSERT INTO inventories (product_id, qty, updated_at)
      VALUES (${args.productId}::bigint, ${changeQty}::numeric, now())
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
        productId: args.productId,
        changeQty,
        afterQty,
        bizType: INVENTORY_BIZ_TYPES.INIT,
        bizId: null,
        operatorId: args.operatorId ?? null,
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
    return this.searchStock(query, categoryIds, keyword);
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
      conditions.push(Prisma.sql`status = ${query.status}::"ProductStatus"`);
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
    const orderSql = words.length
      ? relevanceOrderSql(keyword, words)
      : query.warning
        ? Prisma.sql`COALESCE(inventory_qty, 0) ASC, id`
        : Prisma.sql`id`;
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<StockPageRawRow[]>`
      WITH matched AS (
        SELECT products.*, i.qty AS inventory_qty
        FROM products
        LEFT JOIN inventories i ON i.product_id = products.id
        WHERE ${whereSql}
      ),
      page AS (
        SELECT id, row_number() OVER (ORDER BY ${orderSql}) AS rn
        FROM matched
        ORDER BY ${orderSql}
        LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      total AS (
        SELECT count(*)::bigint AS total_count, COALESCE(SUM(inventory_qty), 0)::text AS total_qty
        FROM matched
      )
      SELECT p.id, p.code, p.name, p.spec, p.status::text AS status,
             p.min_stock::text AS "minStock", p.max_stock::text AS "maxStock",
             c.name AS "categoryName", b.name AS "brandName", u.name AS "unitName",
             i.qty::text AS qty, t.total_count AS "totalCount", t.total_qty AS "totalQty"
      FROM total t
      LEFT JOIN page ON TRUE
      LEFT JOIN products p ON p.id = page.id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN brands b ON b.id = p.brand_id
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN inventories i ON i.product_id = p.id
      ORDER BY page.rn
    `;
    const total = Number(rows[0]?.totalCount ?? 0);
    const list = rows
      .filter((row): row is StockPageRawRow & { id: bigint } => row.id != null)
      .map((row) => this.toStockItemRow(row));
    return { list, total, totals: { totalQty: qtyText(rows[0]?.totalQty ?? '0') } };
  }

  private toStockItemRow(row: StockPageRawRow & { id: bigint }) {
    const qty = dec(row.qty ?? '0');
    const min = row.minStock != null ? dec(row.minStock) : null;
    const max = row.maxStock != null ? dec(row.maxStock) : null;
    const warningType = qty.lt(0)
      ? 'negative'
      : min != null && qty.lt(min)
        ? 'low'
        : max != null && qty.gt(max)
          ? 'high'
          : null;
    return {
      productId: toWireId(row.id),
      productCode: row.code!,
      productName: row.name!,
      spec: row.spec,
      brandName: row.brandName,
      categoryName: row.categoryName,
      unitName: row.unitName,
      status: row.status!,
      qty: qtyText(qty),
      minStock: min != null ? qtyText(min) : null,
      maxStock: max != null ? qtyText(max) : null,
      warningType,
    };
  }

  async stockWarningCount(): Promise<{ count: number }> {
    const rows = await this.prisma.$queryRaw<Array<{ count: bigint | number }>>`
      SELECT COUNT(*)::bigint AS count
      FROM products p
      LEFT JOIN inventories i ON i.product_id = p.id
      WHERE p.status = ${PRODUCT_STATUS.ENABLED}::"ProductStatus"
        AND (
          (p.min_stock IS NOT NULL AND COALESCE(i.qty, 0) < p.min_stock)
          OR (p.max_stock IS NOT NULL AND COALESCE(i.qty, 0) > p.max_stock)
        )
    `;
    return { count: Number(rows[0]?.count ?? 0) };
  }
  async recordList(query: {
    page: number;
    pageSize: number;
    productId?: number;
    bizType?: string;
    keyword?: string;
  }) {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.productId != null) {
      conditions.push(Prisma.sql`r.product_id = ${BigInt(query.productId)}`);
    } else if (query.keyword?.trim()) {
      const forms = buildSearchForms(query.keyword.trim());
      const patterns = [...new Set([forms.raw, forms.compact].filter(Boolean))].map(
        (value) => `%${escapeLikePattern(value)}%`,
      );
      conditions.push(
        Prisma.join(patterns.map((pattern) => Prisma.sql`p.search_text LIKE ${pattern}`), ' OR '),
      );
    }
    if (query.bizType) {
      conditions.push(Prisma.sql`r.biz_type = ${query.bizType}`);
    }
    const whereSql = Prisma.join(conditions, ' AND ');
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<InventoryRecordPageRaw[]>`
      WITH matched AS (
        SELECT r.id, p.code AS "productCode", p.name AS "productName", p.spec,
               r.change_qty::text AS "changeQty", r.after_qty::text AS "afterQty",
               r.biz_type::text AS "bizType", r.biz_id AS "bizId", r.remark,
               u.name AS "operatorName", r.created_at AS "createdAt",
               so.order_no AS "saleOrderNo", sc.name AS "saleCustomerName",
               sr.return_no AS "returnNo", rc.name AS "returnCustomerName",
               po.order_no AS "purchaseOrderNo"
        FROM inventory_records r
        JOIN products p ON p.id = r.product_id
        LEFT JOIN users u ON u.id = r.operator_id
        LEFT JOIN sales_orders so ON so.id = r.biz_id AND r.biz_type::text IN (${Prisma.join(SALE_BIZ_TYPES)})
        LEFT JOIN customers sc ON sc.id = so.customer_id
        LEFT JOIN sale_return_orders sr ON sr.id = r.biz_id AND r.biz_type::text IN (${Prisma.join(RETURN_BIZ_TYPES)})
        LEFT JOIN customers rc ON rc.id = sr.customer_id
        LEFT JOIN purchase_orders po ON po.id = r.biz_id AND r.biz_type::text IN (${Prisma.join(PURCHASE_BIZ_TYPES)})
        WHERE ${whereSql}
      ),
      page AS (
        SELECT id, row_number() OVER (ORDER BY id DESC) AS rn
        FROM matched
        ORDER BY id DESC
        LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      total AS (
        SELECT count(*)::bigint AS "totalCount" FROM matched
      )
      SELECT m.*, t."totalCount"
      FROM total t
      LEFT JOIN page ON TRUE
      LEFT JOIN matched m ON m.id = page.id
      ORDER BY page.rn
    `;
    const total = Number(rows[0]?.totalCount ?? 0);
    const list = rows
      .filter((row): row is InventoryRecordPageRaw & { id: bigint } => row.id != null)
      .map((row) => this.toRecordDtoRow(row));
    return { list, total };
  }

  private toRecordDtoRow(row: InventoryRecordPageRaw & { id: bigint }) {
    return {
      id: toWireId(row.id),
      productCode: row.productCode!,
      productName: row.productName!,
      spec: row.spec,
      changeQty: qtyText(row.changeQty ?? '0'),
      afterQty: qtyText(row.afterQty ?? '0'),
      bizType: row.bizType!,
      bizTypeName: INVENTORY_BIZ_TYPE_NAMES[row.bizType as keyof typeof INVENTORY_BIZ_TYPE_NAMES] ?? row.bizType,
      bizId: toWireIdOrNull(row.bizId),
      orderNo: row.saleOrderNo ?? row.returnNo ?? row.purchaseOrderNo ?? null,
      customerName: row.saleCustomerName ?? row.returnCustomerName ?? null,
      remark: row.remark,
      operatorName: row.operatorName,
      createdAt: formatDateTime(row.createdAt!),
    };
  }

}