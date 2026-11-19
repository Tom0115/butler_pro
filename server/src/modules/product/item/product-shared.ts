import type { InventoryBizType, ProductDto, ProductStatus } from '@butler/api-contracts';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec } from '@butler/money-kernel/decimal';
import { moneyWire, quantityWire } from '../../../common/money/index.js';
import { toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import { buildSearchText, compactKey } from '../../../common/utils/search-text.js';
import { formatDateTime } from '../../../common/utils/date.js';

export { normalizeForDup };

const DUP_SEPARATOR = '\u0001';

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
    categoryId: dto.categoryId ?? null,
    brandId: dto.brandId ?? null,
    spec: dto.spec,
    unitId: dto.unitId,
    salePrice: moneyWire(dto.salePrice),
    minStock: dto.minStock != null ? moneyWire(dto.minStock) : null,
    maxStock: dto.maxStock != null ? moneyWire(dto.maxStock) : null,
    status: dto.status,
    remark: dto.remark,
  };
}

export function splitAliasColumn(raw: string | null | undefined): string[] {
  return raw ? raw.split(',').filter(Boolean) : [];
}

export function moneyEquals(a: unknown, b: unknown): boolean {
  const an = a == null ? null : String(a);
  const bn = b == null ? null : String(b);
  if (an === null || bn === null) return an === null && bn === null;
  return dec(an).equals(dec(bn));
}

export function canonicalSearchText(parts: {
  name: string;
  code: string;
  spec: string | null | undefined;
  aliases: readonly string[];
}): string {
  return buildSearchText({ ...parts, aliases: canonicalAliases(parts.aliases) });
}

export function purchasePriceInput(value: string | null | undefined): { purchasePrice?: string | null } {
  if (value === undefined) return {};
  return { purchasePrice: value != null ? moneyWire(value) : null };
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
    categoryId: toWireIdOrNull(r.categoryId),
    categoryName: r.category?.name ?? null,
    brandId: toWireIdOrNull(r.brandId),
    brandName: r.brand?.name ?? null,
    spec: r.spec,
    unitId: toWireId(r.unitId),
    unitName: r.unit?.name ?? '',
    salePrice: moneyWire(r.salePrice),
    minStock: r.minStock != null ? moneyWire(r.minStock) : null,
    maxStock: r.maxStock != null ? moneyWire(r.maxStock) : null,
    status: r.status,

    version: r.version,
    remark: r.remark,

    purchasePrice: r.purchasePrice != null ? moneyWire(r.purchasePrice) : null,
    qty: r.inventory ? quantityWire(r.inventory.qty) : '0.00',

    initialQty: records == null ? undefined : records[0] != null ? quantityWire(records[0].changeQty) : '0.00',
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
  purchasePrice: Prisma.Decimal | null;
  status: string;
  remark: string | null;
}

export function productAuditSnapshot(r: ProductAuditRow) {
  return {
    code: r.code,
    name: r.name,
    spec: r.spec,
    aliases: r.aliases,
    categoryId: toWireIdOrNull(r.categoryId),
    brandId: toWireIdOrNull(r.brandId),
    unitId: toWireId(r.unitId),
    minStock: r.minStock != null ? r.minStock.toString() : null,
    maxStock: r.maxStock != null ? r.maxStock.toString() : null,
    salePrice: r.salePrice.toString(),
    purchasePrice: priceText(r.purchasePrice),
    status: r.status,
    remark: r.remark,
  };
}

export interface ProductDeleteRow extends ProductAuditRow {
  id: bigint;
}

function priceText(v: Prisma.Decimal | string | null): string | null {
  if (v == null) return null;
  return new Prisma.Decimal(v.toString()).toString();
}
