import {
  PRODUCT_STATUS,
  PRODUCT_SUGGEST_LIMIT_DEFAULT,
} from '@butler/api-contracts';
import type {
  ProductSuggestItemDto,
  ProductSuggestQuery,
  ProductSuggestResult,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactMoney, exactMoneyNullable, exactQuantity } from '@butler/money-kernel';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import {
  buildSearchOrder,
  buildSearchPlan,
  buildSearchWhere,
  type SearchPlan,
} from '../../../common/search/engine.js';
import { nextSuggestPhase, type SearchPhaseOutcome } from '../../../common/search/engine.js';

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
  stockQty: string | null;
};

@Injectable()
export class ProductSuggestService {
  constructor(private readonly prisma: PrismaService) {}

  async suggest(query: ProductSuggestQuery): Promise<ProductSuggestResult> {
    const q = (query.keywords ?? '').trim();
    const limit = query.limit ?? PRODUCT_SUGGEST_LIMIT_DEFAULT;
    if (!q) return { list: [], hasMore: false };
    return this.suggestWith(this.prisma as unknown as SuggestDb, q, limit);
  }

  private async suggestWith(db: SuggestDb, q: string, limit: number): Promise<ProductSuggestResult> {
    const plan = buildSearchPlan(q);
    if (plan.words.length === 0 && plan.phrases.length === 0) {
      return { list: [], hasMore: false };
    }
    const rows = await this.queryPhase(db, plan, limit);
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const list: ProductSuggestItemDto[] = pageRows.map((row) => ({
      id: toWireId(row.id),
      code: row.code,
      name: row.name,
      spec: row.spec,
      brandName: row.brandName,
      unitName: row.unitName,
      salePrice: exactMoney(row.salePrice),
      purchasePrice: exactMoneyNullable(row.purchasePrice),
      stockQty: row.stockQty == null ? '0.00' : exactQuantity(row.stockQty),
      status: row.status as ProductSuggestItemDto['status'],
    }));
    return { list, hasMore };
  }

  private async queryPhase(db: SuggestDb, plan: SearchPlan, limit: number): Promise<SuggestRow[]> {
    const base = [Prisma.sql`status = ${PRODUCT_STATUS.ENABLED}::"ProductStatus"`];
    const orderSql = buildSearchOrder(plan);
    const executed: SearchPhaseOutcome[] = [];
    let rows: SuggestRow[] = [];
    for (;;) {
      const phase = nextSuggestPhase(plan, executed);
      if (!phase) return rows;
      const whereSql = await buildSearchWhere(db, plan, phase, base, 'products');
      const phaseOrderSql =
        phase === 'fallback-split' ? buildSearchOrder(plan, 'fallback-split') : orderSql;
      rows = await this.runQuery(db, whereSql, phaseOrderSql, limit);
      if (rows.length > 0) return rows;
      executed.push({ phase, total: rows.length });
    }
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
             i.qty::text AS "stockQty", m.rn
      FROM matched m
      JOIN products p ON p.id = m.id
      LEFT JOIN brands b ON b.id = p.brand_id
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN inventories i ON i.product_id = p.id
      ORDER BY m.rn
    `;
  }
}
