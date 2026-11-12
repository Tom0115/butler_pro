import type { InventoryBizType, ProductDto, ProductStatus } from '@butler/api-contracts';
import {
  AUTO_CODE_PREFIX,
  codeIssue,
  ERR,
  isReservedAutoCode,
} from '@butler/api-contracts';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { logger } from '../../../common/logger/index.js';
import { dec, moneyText, qtyText, round2 } from '../../../common/utils/money.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { buildSearchText, compactKey } from '../../../common/utils/search-text.js';
import { addDays, formatDate, formatDateTime, parseDate } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';

export { normalizeForDup };

export const DUP_SEPARATOR = '\u0001';

export function dupKeyOf(
  name: string,
  spec: string | null | undefined,
  brandId: number | bigint | null | undefined,
): string {
  return `${normalizeForDup(name)}${DUP_SEPARATOR}${normalizeForDup(spec ?? '')}${DUP_SEPARATOR}${brandId != null ? String(brandId) : ''}`;
}

export interface ProductEditableInput {
  code: string;
  name: string;
  aliases: string[];
  spec: string | null;
  categoryId: number | bigint | null;
  brandId: number | bigint | null;
  unitId: number | bigint;
  salePrice: string;
  minStock: string | null;
  maxStock: string | null;
  status: ProductStatus;
  remark: string | null;
}

export function toProductData(dto: ProductEditableInput) {
  return {
    code: dto.code,
    name: dto.name,
    aliases: dto.aliases.length ? dto.aliases.join(',') : null,
    searchText: buildSearchText({
      name: dto.name,
      code: dto.code,
      spec: dto.spec,
      aliases: dto.aliases,
    }),

    nameNorm: normalizeForDup(dto.name),
    specNorm: dto.spec ? compactKey(dto.spec) : null,
    dupKey: dupKeyOf(dto.name, dto.spec, dto.brandId),
    categoryId: dto.categoryId ?? null,
    brandId: dto.brandId ?? null,
    spec: dto.spec,
    unitId: dto.unitId,
    salePrice: moneyText(dto.salePrice),
    minStock: dto.minStock != null ? moneyText(dto.minStock) : null,
    maxStock: dto.maxStock != null ? moneyText(dto.maxStock) : null,
    status: dto.status,
    remark: dto.remark,
  };
}

export function splitAliasColumn(raw: string | null | undefined): string[] {
  return raw ? raw.split(',').filter(Boolean) : [];
}

export function purchasePriceInput(value: string | null | undefined): { purchasePrice?: string | null } {
  if (value === undefined) return {};
  return { purchasePrice: value != null ? moneyText(value) : null };
}

export type ProductListRow = Prisma.ProductGetPayload<{
  include: {
    category: { select: { name: true } };
    brand: { select: { name: true } };
    unit: { select: { name: true } };
    inventory: { select: { qty: true } };
  };
}>;

export type ProductDetailRow = Prisma.ProductGetPayload<{
  include: {
    category: { select: { name: true } };
    brand: { select: { name: true } };
    unit: { select: { name: true } };
    inventory: { select: { qty: true } };
    inventoryRecords: {
      where: { bizType: InventoryBizType };
      orderBy: { id: 'asc' };
      take: 1;
      select: { changeQty: true };
    };
  };
}>;

export function toProductDto(r: ProductListRow | ProductDetailRow): ProductDto {
  const records = 'inventoryRecords' in r ? r.inventoryRecords : undefined;
  return {
    id: toWireId(r.id),
    code: r.code,
    name: r.name,
    aliases: splitAliasColumn(r.aliases),
    categoryId: r.categoryId != null ? Number(r.categoryId) : null,
    categoryName: r.category?.name ?? null,
    brandId: r.brandId != null ? Number(r.brandId) : null,
    brandName: r.brand?.name ?? null,
    spec: r.spec,
    unitId: Number(r.unitId),
    unitName: r.unit?.name ?? '',
    salePrice: moneyText(r.salePrice),
    minStock: r.minStock != null ? moneyText(r.minStock) : null,
    maxStock: r.maxStock != null ? moneyText(r.maxStock) : null,
    status: r.status,

    version: r.version,
    remark: r.remark,

    purchasePrice: r.purchasePrice != null ? moneyText(r.purchasePrice) : null,
    qty: r.inventory ? qtyText(r.inventory.qty) : '0.00',

    initialQty: records == null ? undefined : records[0] != null ? qtyText(records[0].changeQty) : '0.00',
    createdAt: formatDateTime(r.createdAt),
  };
}

export interface ProductAuditRow {
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: Prisma.Decimal | null;
  maxStock: Prisma.Decimal | null;
  salePrice: Prisma.Decimal;
  status: string;
  remark: string | null;
}

export function productAuditSnapshot(r: ProductAuditRow) {
  return {
    code: r.code,
    name: r.name,
    spec: r.spec,
    aliases: r.aliases,
    categoryId: r.categoryId != null ? Number(r.categoryId) : null,
    brandId: r.brandId != null ? Number(r.brandId) : null,
    unitId: Number(r.unitId),
    minStock: r.minStock != null ? r.minStock.toString() : null,
    maxStock: r.maxStock != null ? r.maxStock.toString() : null,
    salePrice: r.salePrice.toString(),
    status: r.status,
    remark: r.remark,
  };
}

export interface ProductDeleteRow extends ProductAuditRow {
  id: bigint;
  purchasePrice: Prisma.Decimal | null;
}

export function productDeleteSnapshot(r: ProductDeleteRow) {
  return {
    ...productAuditSnapshot(r),
    purchasePrice: priceText(r.purchasePrice),
  };
}

export interface ProductDeleteLineRow {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  unitId: bigint;

  salePrice: Prisma.Decimal | string;
  purchasePrice: Prisma.Decimal | string | null;
}

export function productDeleteLine(r: ProductDeleteLineRow) {
  return {
    id: toWireId(r.id),
    code: r.code,
    name: r.name,
    spec: r.spec,
    unitId: Number(r.unitId),
    salePrice: priceText(r.salePrice),
    purchasePrice: priceText(r.purchasePrice),
  };
}

function priceText(v: Prisma.Decimal | string | null): string | null {
  if (v == null) return null;
  return new Prisma.Decimal(v.toString()).toString();
}

const UNMATCHED_POSITION = 2147483647;

const UNMATCHED_POSITION_SQL = Prisma.raw(`CAST(${UNMATCHED_POSITION} AS int)`);
const ZERO_SQL = Prisma.raw('CAST(0 AS int)');

export function relevanceOrderSql(
  q: string,
  words: string[],
  exact?: { phrase: string; compact: string; codePrefixPattern: string },
): Prisma.Sql {
  const nameNorm = normalizeForDup(q);
  const nameNormPrefix = `${escapeLikePattern(nameNorm)}%`;
  const specNorm = compactKey(q);
  const specNormPrefix = `${escapeLikePattern(specNorm)}%`;
  const specExact = specNorm ? Prisma.sql`WHEN spec_norm = ${specNorm} THEN 0` : Prisma.empty;
  const specPrefix = specNorm ? Prisma.sql`WHEN spec_norm LIKE ${specNormPrefix} THEN 1` : Prisma.empty;

  const txt = Prisma.sql`lower(name || ' ' || coalesce(spec, ''))`;
  const first = words[0];
  const position = first
    ? Prisma.sql`COALESCE(NULLIF(position(${first} in ${txt}), 0), ${UNMATCHED_POSITION_SQL})`
    : Prisma.sql`${UNMATCHED_POSITION_SQL}`;
  const hits = words.length
    ? Prisma.sql`(${Prisma.join(
        words.map(
          (w) =>
            Prisma.sql`(length(${txt}) - length(replace(${txt}, ${w}, ''))) / ${Prisma.raw(
              String(w.length),
            )}`,
        ),
        ' + ',
      )})`
    : Prisma.sql`${ZERO_SQL}`;

  let tier: Prisma.Sql | null = null;
  if (exact) {
    let t: Prisma.Sql = Prisma.raw('CAST(4 AS int)');
    if (exact.compact) {
      t = Prisma.sql`CASE WHEN search_text LIKE ${`%${escapeLikePattern(exact.compact)}%`} THEN 3 ELSE ${t} END`;
    }
    if (exact.phrase) {
      t = Prisma.sql`CASE WHEN search_text LIKE ${`%${escapeLikePattern(exact.phrase)}%`} THEN 2 ELSE ${t} END`;
    }
    t = Prisma.sql`CASE WHEN lower(code) LIKE ${exact.codePrefixPattern} THEN 1 ELSE ${t} END`;
    t = Prisma.sql`CASE WHEN lower(code) = ${exact.phrase} THEN 0 ELSE ${t} END`;
    tier = t;
  }
  const head = tier ? Prisma.sql`${tier}, ` : Prisma.empty;
  return Prisma.sql`
    ${head}CASE WHEN name_norm = ${nameNorm} THEN 0 ${specExact}
         WHEN name_norm LIKE ${nameNormPrefix} ESCAPE '\\' THEN 1
         ${specPrefix} ELSE 2 END,
    ${position},
    ${hits} DESC,
    name ASC, id ASC
  `;
}

export function saleAvgWindow(now: Date): { start: Date; end: Date } {
  const today = parseDate(formatDate(now));
  return { start: addDays(today, -29), end: today };
}

export function computeSaleAvg(args: {

  totalAmount: string;
  totalQty: string;

  salePrice: string;
}): { avgUnitPrice: string | null; qty: string; deviationPct: string } {
  const qty = dec(args.totalQty);
  if (qty.lte(0) || dec(args.totalAmount).lte(0)) {

    return { avgUnitPrice: null, qty: qty.lte(0) ? '0.00' : moneyText(args.totalQty), deviationPct: '0.00' };
  }
  const avg = round2(dec(args.totalAmount).div(qty));
  const sale = dec(args.salePrice);

  const pct = sale.gt(0) ? avg.minus(sale).div(sale).times(100).toDecimalPlaces(2) : dec('0');

  const pctText = pct.isZero() ? '0.00' : `${pct.gt(0) ? '+' : ''}${pct.toFixed(2)}`;

  return { avgUnitPrice: moneyText(avg), qty: moneyText(args.totalQty), deviationPct: pctText };
}

const COUNTER_SCOPE = 'product';

type CodeDb = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;

const AUTO_CODE_PATTERN = `^${AUTO_CODE_PREFIX}[0-9]{1,18}$`;

export function assertCodeShape(code: string, opts: { generated?: boolean } = {}): void {
  const issue = codeIssue(code);
  if (issue) throw new BizException(ERR.PRODUCT.CODE_INVALID, `编码"${code}"${issue}`);
  if (opts.generated !== true && isReservedAutoCode(code)) {
    throw new BizException(
      ERR.PRODUCT.CODE_INVALID,
      `编码"${code}"是系统自动编码保留段（P+数字），请换一个`,
    );
  }
}

export async function nextAutoCode(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
): Promise<string> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq") VALUES (${COUNTER_SCOPE}, 1001)
    ON CONFLICT ("scope") DO UPDATE SET "seq" = "product_code_counters"."seq" + 1
    RETURNING "seq"
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {

    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  return `${AUTO_CODE_PREFIX}${String(seq)}`;
}

export async function reserveAutoCodes(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  count: number,
): Promise<string[]> {
  if (count <= 0) return [];
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq") VALUES (${COUNTER_SCOPE}, (${1000 + count})::bigint)
    ON CONFLICT ("scope") DO UPDATE SET "seq" = "product_code_counters"."seq" + (${count})::bigint
    RETURNING "seq"
  `;
  const end = rows[0]?.seq;
  if (end == null) {
    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  const endSeq = Number(end);
  const codes: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    codes.push(`${AUTO_CODE_PREFIX}${String(endSeq - offset)}`);
  }
  return codes;
}

export async function resyncAutoCodeCounter(db: CodeDb): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "product_code_counters" ("scope", "seq")
    SELECT ${COUNTER_SCOPE}, COALESCE(MAX(substring("code" from 2)::bigint), 1000)
      FROM "products"
     WHERE "code" ~* ${AUTO_CODE_PATTERN}
    ON CONFLICT ("scope") DO UPDATE
       SET "seq" = GREATEST("product_code_counters"."seq", EXCLUDED."seq")
  `;
}

export async function withProductCode<T>(
  db: CodeDb,
  args: { auto: boolean; manualCode?: string | null; write: (code: string) => Promise<T> },
): Promise<T> {
  const manual = args.manualCode ?? null;
  if (!args.auto) {

    if (manual == null) throw new BizException(ERR.PRODUCT.CODE_INVALID, '编码不能为空');
    return args.write(manual);
  }
  for (let attempt = 0; ; attempt += 1) {
    const code = await nextAutoCode(db);
    try {
      return await args.write(code);
    } catch (e) {
      const drift = attempt === 0 && isAutoCodeConflict(e);
      if (!drift) throw e;
      await resyncAutoCodeCounter(db);
    }
  }
}

function isAutoCodeConflict(e: unknown): boolean {
  if (!(e instanceof BizException) || e.bizCode !== ERR.PRODUCT.CODE_EXISTS) return false;
  const field = (e.bizDetails as { uniqueField?: string } | undefined)?.uniqueField;
  if (field === 'code') return true;
  if (field == null) {
    logger.warn('自动编码：唯一冲突未带 uniqueField（约束名未识别），按非编码冲突处理、不重试');
  }
  return false;
}
