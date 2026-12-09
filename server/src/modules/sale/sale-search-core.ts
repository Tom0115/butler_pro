import { Prisma } from '../../generated/prisma-client/client.js';
import { escapeLikePattern } from '../../common/utils/like-escape.js';
import { unitNeedles, type KeywordUnit } from '../../common/search/keyword-query.js';
import {
  buildProductSearchPlan,
  detailMatchNeedles,
  phraseMatchSql,
  resolveKeywordBrandIds,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../../common/search/engine.js';

export function buildSaleSearchPlan(keyword: string): ProductSearchPlan {
  return buildProductSearchPlan(keyword);
}

function headPattern(value: string): string {
  return `%${escapeLikePattern(value)}%`;
}

function phaseUnits(plan: ProductSearchPlan, phase: ProductSearchPhase): KeywordUnit[] {
  if (phase === 'precise') return plan.phrases;
  const words = phase === 'fallback-split' ? (plan.looseWords ?? plan.words) : plan.words;
  return words.map((word) => ({ raw: word, compact: '' }));
}

type SaleDocSearchShape = {
  docAlias: string;
  docNoColumns: string[];
  itemAlias: string;
  itemTable: string;
  itemFk: string;
};

const ORDER_SEARCH: SaleDocSearchShape = {
  docAlias: 'so',
  docNoColumns: ['so.order_no', 'c.name'],
  itemAlias: 'soi',
  itemTable: 'sales_order_items',
  itemFk: 'sales_order_id',
};

const RETURN_SEARCH: SaleDocSearchShape = {
  docAlias: 'ro',
  docNoColumns: ['ro.return_no', 'c.name', 'sro.order_no'],
  itemAlias: 'sri',
  itemTable: 'sale_return_items',
  itemFk: 'return_order_id',
};

async function buildSaleDocKeywordWhere(
  db: Pick<Prisma.TransactionClient, 'brand'>,
  plan: ProductSearchPlan,
  phase: ProductSearchPhase,
  t: SaleDocSearchShape,
): Promise<Prisma.Sql> {
  const units = phaseUnits(plan, phase);
  if (units.length === 0) return Prisma.sql`TRUE`;
  const brandIdsByNeedle = await resolveKeywordBrandIds(db, units.flatMap(unitNeedles));
  const parts: Prisma.Sql[] = [];
  for (const unit of units) {
    const rawPattern = headPattern(unit.raw);
    const brandIds = [...new Set(unitNeedles(unit).flatMap((n) => brandIdsByNeedle.get(n) ?? []))];
    const header = Prisma.sql`(${Prisma.join(
      t.docNoColumns.map((col) => Prisma.sql`${Prisma.raw(col)} ILIKE ${rawPattern}`),
      ' OR ',
    )})`;
    const item = Prisma.sql`EXISTS (
      SELECT 1
      FROM ${Prisma.raw(t.itemTable)} ${Prisma.raw(t.itemAlias)}
      LEFT JOIN products sp ON sp.id = ${Prisma.raw(`${t.itemAlias}.product_id`)}
      WHERE ${Prisma.raw(`${t.itemAlias}.${t.itemFk}`)} = ${Prisma.raw(`${t.docAlias}.id`)}
        AND (${phraseMatchSql(t.itemAlias, unit, [])} OR (sp.id IS NOT NULL AND ${phraseMatchSql('sp', unit, brandIds)}))
    )`;
    parts.push(Prisma.sql`(${Prisma.join([header, item], ' OR ')})`);
  }
  return Prisma.join(parts, ' AND ');
}

export function buildSaleKeywordWhere(
  db: Pick<Prisma.TransactionClient, 'brand'>,
  plan: ProductSearchPlan,
  phase: ProductSearchPhase,
): Promise<Prisma.Sql> {
  return buildSaleDocKeywordWhere(db, plan, phase, ORDER_SEARCH);
}

export function buildReturnKeywordWhere(
  db: Pick<Prisma.TransactionClient, 'brand'>,
  plan: ProductSearchPlan,
  phase: ProductSearchPhase,
): Promise<Prisma.Sql> {
  return buildSaleDocKeywordWhere(db, plan, phase, RETURN_SEARCH);
}

export function withSearchMatched<R extends { searchText: string }, D extends object>(
  rawItems: ReadonlyArray<R>,
  dtoItems: D[],
  keyword?: string,
): Array<D & { searchMatched: boolean }> {
  const needles = detailMatchNeedles(keyword ?? '');
  return dtoItems.map((dto, idx) => ({
    ...dto,
    searchMatched: needles.some((n) => rawItems[idx]?.searchText.includes(n)),
  }));
}
