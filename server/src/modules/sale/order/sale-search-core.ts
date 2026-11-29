import { Prisma } from '../../../generated/prisma-client/client.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { unitNeedles, type KeywordUnit } from '../../../common/utils/keyword-query.js';
import {
  buildProductSearchPlan,
  phraseMatchSql,
  resolveKeywordBrandIds,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../../product/item/product-search.js';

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

export async function buildSaleKeywordWhere(
  db: Pick<Prisma.TransactionClient, 'brand'>,
  plan: ProductSearchPlan,
  phase: ProductSearchPhase,
): Promise<Prisma.Sql> {
  const units = phaseUnits(plan, phase);
  if (units.length === 0) return Prisma.sql`TRUE`;
  const brandIdsByNeedle = await resolveKeywordBrandIds(db, units.flatMap(unitNeedles));
  const parts: Prisma.Sql[] = [];
  for (const unit of units) {
    const rawPattern = headPattern(unit.raw);
    const brandIds = [...new Set(unitNeedles(unit).flatMap((n) => brandIdsByNeedle.get(n) ?? []))];
    const header = Prisma.sql`(so.order_no ILIKE ${rawPattern} OR c.name ILIKE ${rawPattern})`;
    const item = Prisma.sql`EXISTS (
      SELECT 1
      FROM sales_order_items soi
      LEFT JOIN products sp ON sp.id = soi.product_id
      WHERE soi.sales_order_id = so.id
        AND (${phraseMatchSql('soi', unit, [])} OR (sp.id IS NOT NULL AND ${phraseMatchSql('sp', unit, brandIds)}))
    )`;
    parts.push(Prisma.sql`(${Prisma.join([header, item], ' OR ')})`);
  }
  return Prisma.join(parts, ' AND ');
}

export async function buildReturnKeywordWhere(
  db: Pick<Prisma.TransactionClient, 'brand'>,
  plan: ProductSearchPlan,
  phase: ProductSearchPhase,
): Promise<Prisma.Sql> {
  const units = phaseUnits(plan, phase);
  if (units.length === 0) return Prisma.sql`TRUE`;
  const brandIdsByNeedle = await resolveKeywordBrandIds(db, units.flatMap(unitNeedles));
  const parts: Prisma.Sql[] = [];
  for (const unit of units) {
    const rawPattern = headPattern(unit.raw);
    const brandIds = [...new Set(unitNeedles(unit).flatMap((n) => brandIdsByNeedle.get(n) ?? []))];
    const header = Prisma.sql`(ro.return_no ILIKE ${rawPattern} OR c.name ILIKE ${rawPattern} OR sro.order_no ILIKE ${rawPattern})`;
    const item = Prisma.sql`EXISTS (
      SELECT 1
      FROM sale_return_items sri
      LEFT JOIN products sp ON sp.id = sri.product_id
      WHERE sri.return_order_id = ro.id
        AND (${phraseMatchSql('sri', unit, [])} OR (sp.id IS NOT NULL AND ${phraseMatchSql('sp', unit, brandIds)}))
    )`;
    parts.push(Prisma.sql`(${Prisma.join([header, item], ' OR ')})`);
  }
  return Prisma.join(parts, ' AND ');
}
