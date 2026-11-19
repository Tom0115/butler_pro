import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { ProductSuggestItem, ProductSuggestQuery, ProductSuggestResult } from '@butler/api-contracts';
import { PRODUCT_STATUS } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { withStatementBudget } from '../../../common/db/statement-budget.js';
import { moneyWire, quantityWire } from '../../../common/money/index.js';
import { buildProductSearchOrder, buildProductSearchPlan, buildProductSearchWhere, type ProductSearchPlan } from './product-search-core.js';
import { toWireId } from '../../../common/utils/wire-id.js';

type SuggestDb = Pick<Prisma.TransactionClient, '$queryRaw' | 'brand'>;

type SuggestRow = {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  status: string;
  salePrice: string;
  purchasePrice: string | null;
  brandName: string | null;
  unitName: string;
  qty: string | null;
};

@Injectable()
export class ProductSuggestService {
  constructor(private readonly prisma: PrismaService) {}

  async suggest(query: ProductSuggestQuery): Promise<ProductSuggestResult> {
    const q = (query.keywords ?? '').trim();
    const limit = query.limit ?? 20;
    if (!q) return { list: [], hasMore: false };
    return withStatementBudget(this.prisma, (db) => this.suggestWith(db as unknown as SuggestDb, q, limit));
  }

  private async suggestWith(db: SuggestDb, q: string, limit: number): Promise<ProductSuggestResult> {
    const plan = buildProductSearchPlan(q);
    if (plan.words.length === 0 && plan.phrases.length === 0) {
      return { list: [], hasMore: false };
    }
    const rows = await this.queryPhase(db, plan, limit);
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const list: ProductSuggestItem[] = pageRows.map((row) => ({
      id: toWireId(row.id),
      code: row.code,
      name: row.name,
      spec: row.spec,
      brandName: row.brandName,
      unitName: row.unitName,
      salePrice: moneyWire(row.salePrice),
      purchasePrice: row.purchasePrice == null ? null : moneyWire(row.purchasePrice),
      qty: row.qty == null ? '0.00' : quantityWire(row.qty),
      status: row.status as ProductSuggestItem['status'],
    }));
    return { list, hasMore };
  }

  private async queryPhase(db: SuggestDb, plan: ProductSearchPlan, limit: number): Promise<SuggestRow[]> {
    const base = [Prisma.sql`status = ${PRODUCT_STATUS.ENABLED}::"ProductStatus"`];
    const whereSql = await buildProductSearchWhere(db, plan, 'precise', base, 'products');
    const orderSql = buildProductSearchOrder(plan);
    const preciseRows = await this.runQuery(db, whereSql, orderSql, limit);
    if (preciseRows.length > 0 || plan.phrases.length === 0 || plan.words.length === 0) {
      return preciseRows;
    }
    const fallbackWhere = await buildProductSearchWhere(db, plan, 'fallback', base, 'products');
    return this.runQuery(db, fallbackWhere, orderSql, limit);
  }

  private runQuery(db: SuggestDb, whereSql: Prisma.Sql, orderSql: Prisma.Sql, limit: number): Promise<SuggestRow[]> {
    return db.$queryRaw<SuggestRow[]>`
      WITH matched AS (
        SELECT id, row_number() OVER (ORDER BY ${orderSql}) AS rn
        FROM products
        WHERE ${whereSql}
        ORDER BY ${orderSql}
        LIMIT ${limit + 1}
      )
      SELECT p.id, p.code, p.name, p.spec, p.status::text AS status,
             p.sale_price::text AS "salePrice",
             p.purchase_price::text AS "purchasePrice",
             b.name AS "brandName", u.name AS "unitName",
             i.qty::text AS qty, m.rn
      FROM matched m
      JOIN products p ON p.id = m.id
      LEFT JOIN brands b ON b.id = p.brand_id
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN inventories i ON i.product_id = p.id
      ORDER BY m.rn
    `;
  }
}