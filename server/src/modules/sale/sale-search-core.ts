import { Prisma } from '../../generated/prisma-client/client.js';
import { escapeLikePattern } from '../../common/utils/like-escape.js';
import { unitNeedles, type KeywordUnit } from '../../common/utils/keyword-query.js';
import {
  buildProductSearchPlan,
  phraseMatchSql,
  resolveKeywordBrandIds,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../product/item/product-search.js';
import { nextProductSearchPhase, type ProductSearchPhaseOutcome } from '../product/item/product-plan.js';

export function buildSaleSearchPlan(keyword: string): ProductSearchPlan {
  return buildProductSearchPlan(keyword);
}

// 命中行定位的词集：精确词元双形态 ∪ 回退分词 ∪ 2b 切分词去重——与列表命中语义对齐（单据经切分词命中时，含任一切分词的行即命中行）
export function detailMatchNeedles(keyword: string): string[] {
  if (!keyword.trim()) return [];
  const plan = buildSaleSearchPlan(keyword);
  return [
    ...new Set([
      ...plan.phrases.flatMap(unitNeedles),
      ...plan.words,
      ...(plan.looseWords ?? []),
    ]),
  ];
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

export async function runSaleSearchLadder<T extends { total: number }>(
  plan: ProductSearchPlan,
  run: (phase: ProductSearchPhase) => Promise<T>,
): Promise<T | undefined> {
  const executed: ProductSearchPhaseOutcome[] = [];
  let last: T | undefined;
  for (;;) {
    const phase = nextProductSearchPhase(plan, executed);
    if (!phase) return last;
    last = await run(phase);
    if (last.total > 0) return last;
    executed.push({ phase, total: last.total });
  }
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
