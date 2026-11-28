import type { PriceTarget, ProductStatus } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec, equalsDecimal, exactMoney, exactQuantity } from '@butler/money-kernel';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { buildSearchText, compactKey } from '../../../common/utils/search-text.js';
import { toDbId } from '../../../common/utils/wire-id.js';

export const DUP_SEPARATOR = '\u0001';

export function dupKeyOf(
  name: string,
  spec: string | null | undefined,
  brandId: string | number | bigint | null | undefined,
): string {
  return `${normalizeForDup(name)}${DUP_SEPARATOR}${normalizeForDup(spec ?? '')}${DUP_SEPARATOR}${brandId != null ? String(brandId) : ''}`;
}

export interface ProductEditableInput {
  code: string;
  name: string;
  aliases: string[];
  spec: string | null;
  categoryId: string | bigint | null;
  brandId: string | bigint | null;
  unitId: string | bigint;
  salePrice: string;
  minStock: string | null;
  maxStock: string | null;
  status: ProductStatus;
  remark: string | null;
}

export function canonicalAliases(aliases: readonly string[]): string[] {
  const unique = new Set<string>();
  aliases.forEach((alias) => {
    const trimmed = alias.trim();
    if (trimmed) unique.add(trimmed);
  });
  return [...unique].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function toProductData(dto: ProductEditableInput) {
  const aliases = canonicalAliases(dto.aliases);
  return {
    code: dto.code,
    name: dto.name,
    aliases: aliases.length ? aliases.join(',') : null,
    searchText: buildSearchText({
      name: dto.name,
      code: dto.code,
      spec: dto.spec,
      aliases,
    }),

    nameNorm: normalizeForDup(dto.name),
    specNorm: dto.spec ? compactKey(dto.spec) : null,
    dupKey: dupKeyOf(dto.name, dto.spec, dto.brandId),
    categoryId: dto.categoryId != null ? toDbId(dto.categoryId) : null,
    brandId: dto.brandId != null ? toDbId(dto.brandId) : null,
    spec: dto.spec,
    unitId: toDbId(dto.unitId),
    salePrice: exactMoney(dto.salePrice),
    minStock: dto.minStock != null ? exactQuantity(dto.minStock) : null,
    maxStock: dto.maxStock != null ? exactQuantity(dto.maxStock) : null,
    status: dto.status,
    remark: dto.remark,
  };
}

export function splitAliasColumn(raw: string | null | undefined): string[] {
  return raw ? raw.split(',').filter(Boolean) : [];
}

export function decimalEquals(a: unknown, b: unknown): boolean {
  const an = a == null ? null : String(a);
  const bn = b == null ? null : String(b);
  if (an === null || bn === null) return an === null && bn === null;
  return equalsDecimal(an, bn);
}

export function canonicalSearchText(parts: {
  name: string;
  code: string;
  spec: string | null | undefined;
  aliases: readonly string[];
}): string {
  return buildSearchText({ ...parts, aliases: canonicalAliases(parts.aliases) });
}

// 库存下限 > 上限（任一缺失不算越界）。
export function isMinGreaterThanMax(
  min: string | null | undefined,
  max: string | null | undefined,
): boolean {
  if (min == null || max == null) return false;
  return dec(min).gt(dec(max));
}

export function purchasePriceInput(value: string | null | undefined): { purchasePrice?: string | null } {
  if (value === undefined) return {};
  return { purchasePrice: value != null ? exactMoney(value) : null };
}

export interface PriceChange {
  target: PriceTarget;
  from: string | null;
  to: string | null;
}

export async function recordPriceHistory(
  tx: Prisma.TransactionClient,
  productId: bigint,
  username: string | null,
  changes: PriceChange[],
): Promise<void> {
  const rows = changes
    .map((c) => ({
      target: c.target,
      from: c.from != null ? exactMoney(c.from) : null,
      to: c.to != null ? exactMoney(c.to) : null,
    }))
    .filter((c) => c.from !== c.to);
  if (!rows.length) return;
  await tx.productPriceHistory.createMany({
    data: rows.map((c) => ({
      productId,
      target: c.target,
      fromPrice: c.from,
      toPrice: c.to,
      username,
    })),
  });
}
