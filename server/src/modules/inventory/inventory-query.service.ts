import { Injectable } from '@nestjs/common';
import {
  INVENTORY_BIZ_TYPES,
  PRODUCT_STATUS,
  STOCK_WARNING,
  type InventoryRecordListQuery,
  type StockListQuery,
} from '@butler/api-contracts';
import { exactQuantity } from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { loadCategorySubtreeIds } from '../product/dictionaries/category-tree.js';
import {
  buildProductSearchOrder,
  buildProductSearchPlan,
  buildProductSearchWhere,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../product/item/product-search.js';
import { stockWarningConditionSql } from './inventory-plan.js';
import {
  toStockListRow,
  toStockRecordRow,
  type StockListRawRow,
  type StockRecordRawRow,
} from './inventory-dto.js';

const SALE_JOIN_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.SALE_OUT, INVENTORY_BIZ_TYPES.REVERSE_SALE];
const RETURN_JOIN_BIZ_TYPES: string[] = [INVENTORY_BIZ_TYPES.SALE_RETURN, INVENTORY_BIZ_TYPES.REVERSE_RETURN];

@Injectable()
export class InventoryQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async stockList(query: StockListQuery) {
    let categoryIds: bigint[] | undefined;
    if (query.categoryId != null) {
      categoryIds = await loadCategorySubtreeIds(this.prisma, toDbId(query.categoryId));
    }
    const keyword = query.keyword?.trim() ?? '';
    return this.searchStockList(query, categoryIds, keyword);
  }

  private async searchStockList(query: StockListQuery, categoryIds: bigint[] | undefined, keyword: string) {
    if (!keyword) return this.loadStockPage(query, categoryIds, buildProductSearchPlan(''), 'fallback');
    const plan = buildProductSearchPlan(keyword);
    if (plan.phrases.length > 0) {
      const precise = await this.loadStockPage(query, categoryIds, plan, 'precise');
      if (precise.total > 0) return precise;
      if (plan.words.length === 0) return precise;
    }
    const fallback = await this.loadStockPage(query, categoryIds, plan, 'fallback');
    if (fallback.total > 0 || plan.looseWords == null) return fallback;
    return this.loadStockPage(query, categoryIds, plan, 'fallback-split');
  }

  private async loadStockPage(
    query: StockListQuery,
    categoryIds: bigint[] | undefined,
    plan: ProductSearchPlan,
    phase: ProductSearchPhase,
  ) {
    const effQty = Prisma.sql`COALESCE(i.qty, 0)`;
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (categoryIds?.length) {
      conditions.push(Prisma.sql`"category_id" IN (${Prisma.join(categoryIds)})`);
    }
    if (query.brandId != null) {
      conditions.push(Prisma.sql`"brand_id" = ${toDbId(query.brandId)}`);
    }
    if (query.status) {
      conditions.push(Prisma.sql`status = ${query.status}::"ProductStatus"`);
    }
    if (query.hideZero) {
      conditions.push(Prisma.sql`${effQty} <> 0`);
    }
    if (query.warning) {
      conditions.push(
        stockWarningConditionSql(effQty, Prisma.sql`products.min_stock`, Prisma.sql`products.max_stock`, query.warning),
      );
    }
    const whereSql = plan.q
      ? await buildProductSearchWhere(this.prisma, plan, phase, conditions, 'products')
      : Prisma.join(conditions, ' AND ');
    const orderSql = plan.words.length
      ? buildProductSearchOrder(plan, phase)
      : query.warning
        ? Prisma.sql`COALESCE(inventory_qty, 0) ASC, id`
        : Prisma.sql`id`;
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<StockListRawRow[]>`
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
      .filter((row): row is StockListRawRow & { id: bigint } => row.id != null)
      .map((row) => toStockListRow(row));
    return { list, total, totals: { totalQty: exactQuantity(rows[0]?.totalQty ?? '0') } };
  }

  async stockWarningCount(): Promise<{ count: number }> {
    const rows = await this.prisma.$queryRaw<Array<{ count: bigint | number }>>`
      SELECT COUNT(*)::bigint AS count
      FROM products p
      LEFT JOIN inventories i ON i.product_id = p.id
      WHERE p.status = ${PRODUCT_STATUS.ENABLED}::"ProductStatus"
        AND ${stockWarningConditionSql(
          Prisma.sql`COALESCE(i.qty, 0)`,
          Prisma.sql`p.min_stock`,
          Prisma.sql`p.max_stock`,
          STOCK_WARNING.WARNED,
        )}
    `;
    return { count: Number(rows[0]?.count ?? 0) };
  }

  async recordList(query: InventoryRecordListQuery) {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    let searchPlan: ProductSearchPlan | null = null;
    if (query.productId != null) {
      conditions.push(Prisma.sql`r.product_id = ${toDbId(query.productId)}`);
    } else if (query.keyword?.trim()) {
      searchPlan = buildProductSearchPlan(query.keyword.trim());
    }
    if (query.bizType) {
      conditions.push(Prisma.sql`r.biz_type = ${query.bizType}`);
    }
    const whereSql = searchPlan
      ? await buildProductSearchWhere(
          this.prisma,
          searchPlan,
          searchPlan.phrases.length > 0 ? 'precise' : 'fallback',
          conditions,
          'p',
        )
      : Prisma.join(conditions, ' AND ');
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<StockRecordRawRow[]>`
      WITH matched AS (
        SELECT r.id, p.code AS "code", p.name AS "productName", p.spec,
               r.change_qty::text AS "changeQty", r.after_qty::text AS "afterQty",
               r.biz_type::text AS "bizType", r.biz_id AS "bizId", r.remark,
               u.name AS "operatorName", r.created_at AS "createdAt",
               so.order_no AS "saleOrderNo", sc.name AS "saleCustomerName",
               sr.return_no AS "returnNo", rc.name AS "returnCustomerName"
        FROM inventory_records r
        JOIN products p ON p.id = r.product_id
        LEFT JOIN users u ON u.id = r.operator_id
        LEFT JOIN sales_orders so ON so.id = r.biz_id AND r.biz_type::text IN (${Prisma.join(SALE_JOIN_BIZ_TYPES)})
        LEFT JOIN customers sc ON sc.id = so.customer_id
        LEFT JOIN sale_return_orders sr ON sr.id = r.biz_id AND r.biz_type::text IN (${Prisma.join(RETURN_JOIN_BIZ_TYPES)})
        LEFT JOIN customers rc ON rc.id = sr.customer_id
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
      .filter((row): row is StockRecordRawRow & { id: bigint } => row.id != null)
      .map((row) => toStockRecordRow(row));
    return { list, total };
  }
}
