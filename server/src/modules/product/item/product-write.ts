import {
  ERR,
  STOCK_RANGE_MESSAGE_TEXT,
  isStockRangeReversed,
  type PriceTarget,
  type ProductStatus,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { equalsDecimal, exactMoney, exactQuantity, isNegMoney } from '@butler/money-kernel';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { toCompactForm } from '../../../common/utils/search-forms.js';
import { buildProductSearchText } from './product-search-text.js';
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

export function assertNonNegativeMoney(value: string, label: string): string {
  const normalized = exactMoney(value);
  if (isNegMoney(normalized)) {
    throw new BizException(ERR.VALIDATION.FAILED, `${label}不能为负`);
  }
  return normalized;
}

function assertNonNegativeQuantity(value: string, label: string): string {
  const normalized = exactQuantity(value);
  if (isNegMoney(normalized)) {
    throw new BizException(ERR.VALIDATION.FAILED, `${label}不能为负`);
  }
  return normalized;
}

export function toProductData(dto: ProductEditableInput) {
  const aliases = canonicalAliases(dto.aliases);
  const salePrice = assertNonNegativeMoney(dto.salePrice, '零售价');
  const minStock = dto.minStock != null ? assertNonNegativeQuantity(dto.minStock, '库存下限') : null;
  const maxStock = dto.maxStock != null ? assertNonNegativeQuantity(dto.maxStock, '库存上限') : null;
  if (isStockRangeReversed(minStock, maxStock)) {
    throw new BizException(ERR.VALIDATION.FAILED, STOCK_RANGE_MESSAGE_TEXT, [
      { field: 'maxStock', message: STOCK_RANGE_MESSAGE_TEXT },
    ]);
  }
  return {
    code: dto.code,
    name: dto.name,
    aliases: aliases.length ? aliases.join(',') : null,
    searchText: buildProductSearchText({
      name: dto.name,
      code: dto.code,
      spec: dto.spec,
      aliases,
    }),

    nameNorm: normalizeForDup(dto.name),
    specNorm: dto.spec ? toCompactForm(dto.spec) : null,
    dupKey: dupKeyOf(dto.name, dto.spec, dto.brandId),
    categoryId: dto.categoryId != null ? toDbId(dto.categoryId) : null,
    brandId: dto.brandId != null ? toDbId(dto.brandId) : null,
    spec: dto.spec,
    unitId: toDbId(dto.unitId),
    salePrice,
    minStock,
    maxStock,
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
  return buildProductSearchText({ ...parts, aliases: canonicalAliases(parts.aliases) });
}

export function purchasePriceInput(value: string | null | undefined): { purchasePrice?: string | null } {
  if (value === undefined) return {};
  return { purchasePrice: value != null ? assertNonNegativeMoney(value, '进货价') : null };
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
