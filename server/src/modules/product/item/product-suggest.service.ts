import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type {
  ProductSuggestItem,
  ProductSuggestQuery,
  ProductSuggestResult,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { moneyText, qtyText } from '../../../common/utils/money.js';
import { PRODUCT_STATUS } from '@butler/api-contracts';
import { buildProductSearchOrder, buildProductSearchPlan, buildProductSearchWhere, type ProductSearchPlan } from './product-search-core.js';
import { toWireId } from '../../../common/utils/wire-id.js';

type SuggestDb = Pick<Prisma.TransactionClient, '$queryRaw' | 'product' | 'brand'>;

@Injectable()
export class ProductSuggestService {
  constructor(private readonly prisma: PrismaService) {}

  async suggest(query: ProductSuggestQuery): Promise<ProductSuggestResult> {
    const q = (query.keywords ?? '').trim();
    const limit = query.limit ?? 20;
    if (!q) return { list: [], hasMore: false };

    return this.suggestWith(this.prisma, q, limit);
  }

  private async suggestWith(
    db: SuggestDb,
    q: string,
    limit: number,
  ): Promise<ProductSuggestResult> {
        const plan = buildProductSearchPlan(q);
        if (plan.words.length === 0 && plan.phrases.length === 0) {
          return { list: [], hasMore: false };
        }

        let ids = await this.queryPhase(db, plan, 'precise', limit);
        if (ids.length === 0 && plan.phrases.length > 0 && plan.words.length > 0) {
          ids = await this.queryPhase(db, plan, 'fallback', limit);
        }

        const hasMore = ids.length > limit;
        const pageIds = ids.slice(0, limit);
        const rows = pageIds.length
          ? await db.product.findMany({
              where: { id: { in: pageIds } },
              select: {
                id: true,
                code: true,
                name: true,
                spec: true,
                status: true,
                salePrice: true,
                purchasePrice: true,
                brand: { select: { name: true } },
                unit: { select: { name: true } },
                inventory: { select: { qty: true } },
              },
            })
          : [];
        const byId = new Map(rows.map((row) => [String(row.id), row]));
        const list: ProductSuggestItem[] = pageIds
          .map((id) => byId.get(String(id)))
          .filter((row): row is NonNullable<typeof row> => row != null)
          .map((row) => ({
            id: toWireId(row.id),
            code: row.code,
            name: row.name,
            spec: row.spec,
            brandName: row.brand?.name ?? null,
            unitName: row.unit.name,
            salePrice: moneyText(row.salePrice.toString()),
            purchasePrice: row.purchasePrice == null ? null : moneyText(row.purchasePrice.toString()),
            qty: row.inventory ? qtyText(row.inventory.qty) : '0.00',
            status: row.status,
          }));
        return { list, hasMore };
  }

  private async queryPhase(
    db: SuggestDb,
    plan: ProductSearchPlan,
    phase: 'precise' | 'fallback',
    limit: number,
  ): Promise<bigint[]> {
    const base = [Prisma.sql`status = ${PRODUCT_STATUS.ENABLED}::"ProductStatus"`];
    const whereSql = await buildProductSearchWhere(db, plan, phase, base, 'products');
    const rows = await db.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM products WHERE ${whereSql}
      ORDER BY ${buildProductSearchOrder(plan)}
      LIMIT ${limit + 1}
    `;
    return rows.map((row) => row.id);
  }
}