import { PRICE_TARGET, type ProductStatus, type ProductUpdateDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { buildProductSearchText } from './product-search-text.js';
import {
  buildProductWriteRow,
  canonicalAliases,
  canonicalSearchText,
  DUP_SEPARATOR,
  sameDecimalValue,
  splitAliasColumn,
  type PriceChange,
  type ProductEditableInput,
} from './product-write.js';

export interface ProductUpdateBefore {
  code: string;
  name: string;
  salePrice: Prisma.Decimal;
  purchasePrice: Prisma.Decimal | null;
  status: ProductStatus;
  unitId: bigint;
  brandId: bigint | null;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  minStock: Prisma.Decimal | null;
  maxStock: Prisma.Decimal | null;
  remark: string | null;
  searchText: string;
  dupKey: string;
  nameNorm: string | null;
  specNorm: string | null;
}

export type ProductWriteRow = ReturnType<typeof buildProductWriteRow>;

export interface ProductUnitChange {
  fromId: bigint;
  toId: bigint;
}

export interface ProductUpdatePatch {
  input: ProductEditableInput;
  data: ProductUpdateData;
  changed: ComparableKey[];
  priceChanges: PriceChange[];
  unitChange?: ProductUnitChange;
}

function mergeProductInput(
  before: ProductUpdateBefore,
  dto: ProductUpdateDto,
): ProductEditableInput {
  return {
    code: dto.code !== undefined ? dto.code : before.code,
    name: dto.name !== undefined ? dto.name : before.name,
    aliases: dto.aliases !== undefined ? dto.aliases : splitAliasColumn(before.aliases),
    spec: dto.spec !== undefined ? dto.spec : before.spec,
    categoryId:
      dto.categoryId !== undefined
        ? dto.categoryId == null
          ? null
          : toDbId(dto.categoryId)
        : before.categoryId,
    brandId:
      dto.brandId !== undefined
        ? dto.brandId == null
          ? null
          : toDbId(dto.brandId)
        : before.brandId,
    unitId: dto.unitId !== undefined ? toDbId(dto.unitId) : before.unitId,
    salePrice: dto.salePrice !== undefined ? dto.salePrice : before.salePrice.toString(),
    purchasePrice:
      dto.purchasePrice !== undefined
        ? dto.purchasePrice
        : before.purchasePrice != null
          ? before.purchasePrice.toString()
          : null,
    minStock:
      dto.minStock !== undefined
        ? dto.minStock
        : before.minStock != null
          ? before.minStock.toString()
          : null,
    maxStock:
      dto.maxStock !== undefined
        ? dto.maxStock
        : before.maxStock != null
          ? before.maxStock.toString()
          : null,
    status: dto.status !== undefined ? dto.status : before.status,
    remark: dto.remark !== undefined ? dto.remark : before.remark,
  };
}

type ComparableKey = keyof ProductWriteRow & keyof ProductUpdateBefore;

export type { ComparableKey };

export type ProductUpdateData = Partial<Pick<ProductWriteRow, ComparableKey>>;

const TEXT_KEYS = ['code', 'name', 'spec', 'status', 'remark'] as const satisfies readonly ComparableKey[];
const ID_KEYS = ['categoryId', 'brandId', 'unitId'] as const satisfies readonly ComparableKey[];
const MONEY_KEYS = ['salePrice', 'purchasePrice'] as const satisfies readonly ComparableKey[];
const QUANTITY_KEYS = ['minStock', 'maxStock'] as const satisfies readonly ComparableKey[];
const DERIVED_KEYS = ['searchText', 'dupKey', 'nameNorm', 'specNorm'] as const satisfies readonly ComparableKey[];

export const PRODUCT_DERIVED_COLUMNS: ReadonlySet<ComparableKey> = new Set(DERIVED_KEYS);

function searchTextDiffBaseline(before: ProductUpdateBefore): string {
  const parts = {
    name: before.name,
    code: before.code,
    spec: before.spec,
    aliases: splitAliasColumn(before.aliases),
  };
  return before.searchText === buildProductSearchText(parts)
    ? canonicalSearchText(parts)
    : before.searchText;
}

function diffProductWrite(
  write: ProductWriteRow,
  before: ProductUpdateBefore,
): { data: ProductUpdateData; changed: ComparableKey[] } {
  const data: ProductUpdateData = {};
  const changed: ComparableKey[] = [];
  const keep = <K extends ComparableKey>(key: K, equal: boolean) => {
    if (!equal) {
      data[key] = write[key];
      changed.push(key);
    }
  };
  for (const key of TEXT_KEYS) keep(key, write[key] === before[key]);
  keep(
    'aliases',
    canonicalAliases(splitAliasColumn(write.aliases)).join(DUP_SEPARATOR) ===
      canonicalAliases(splitAliasColumn(before.aliases)).join(DUP_SEPARATOR),
  );
  for (const key of ID_KEYS) keep(key, write[key] === before[key]);
  for (const key of MONEY_KEYS) keep(key, sameDecimalValue(write[key], before[key]));
  for (const key of QUANTITY_KEYS) keep(key, sameDecimalValue(write[key], before[key]));
  for (const key of DERIVED_KEYS) {
    if (key === 'searchText') {
      keep('searchText', write.searchText === searchTextDiffBaseline(before));
      continue;
    }
    keep(key, write[key] === before[key]);
  }
  return { data, changed };
}

function collectPriceChanges(data: ProductUpdateData, before: ProductUpdateBefore): PriceChange[] {
  const changes: PriceChange[] = [];
  if (data.salePrice !== undefined) {
    changes.push({
      target: PRICE_TARGET.SALE,
      from: before.salePrice.toString(),
      to: data.salePrice,
    });
  }
  if (data.purchasePrice !== undefined) {
    changes.push({
      target: PRICE_TARGET.PURCHASE,
      from: before.purchasePrice != null ? before.purchasePrice.toString() : null,
      to: data.purchasePrice,
    });
  }
  return changes;
}

export function buildProductUpdatePatch(
  before: ProductUpdateBefore,
  dto: ProductUpdateDto,
): ProductUpdatePatch {
  const input = mergeProductInput(before, dto);
  const write = buildProductWriteRow(input);
  const { data, changed } = diffProductWrite(write, before);
  return {
    input,
    data,
    changed,
    priceChanges: collectPriceChanges(data, before),
    ...(data.unitId !== undefined
      ? { unitChange: { fromId: before.unitId, toId: data.unitId } }
      : {}),
  };
}
