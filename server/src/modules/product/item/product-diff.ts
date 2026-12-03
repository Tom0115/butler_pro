import type { ProductStatus, ProductUpdateDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { buildProductSearchText } from './product-search-text.js';
import {
  canonicalAliases,
  canonicalSearchText,
  DUP_SEPARATOR,
  purchasePriceInput,
  sameDecimalValue,
  splitAliasColumn,
  toProductData,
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

export type ProductWriteData = ReturnType<typeof toProductData> & { purchasePrice?: string | null };

interface ProductUpdatePatch {
  input: ProductEditableInput;
  data: ProductUpdateData;
  changed: ComparableKey[];
}

export function idEquals(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'number' || typeof b === 'number') return a === b;
  return toDbId(a as string | bigint) === toDbId(b as string | bigint);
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

type ComparableKey = keyof ProductWriteData & keyof ProductUpdateBefore;

export type { ComparableKey };

export type ProductUpdateData = Partial<Pick<ProductWriteData, ComparableKey>>;

const TEXT_KEYS = ['code', 'name', 'spec', 'status', 'remark'] as const satisfies readonly ComparableKey[];
const ID_KEYS = ['categoryId', 'brandId', 'unitId'] as const satisfies readonly ComparableKey[];
const MONEY_KEYS = ['salePrice'] as const satisfies readonly ComparableKey[];
const QUANTITY_KEYS = ['minStock', 'maxStock'] as const satisfies readonly ComparableKey[];
const DERIVED_KEYS = ['searchText', 'dupKey', 'nameNorm', 'specNorm'] as const satisfies readonly ComparableKey[];

export const PRODUCT_DERIVED_COLUMNS: ReadonlySet<ComparableKey> = new Set(DERIVED_KEYS);

function diffProductWrite(
  write: ProductWriteData,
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
  if (write.purchasePrice !== undefined) {
    keep('purchasePrice', sameDecimalValue(write.purchasePrice, before.purchasePrice));
  }
  for (const key of DERIVED_KEYS) {
    if (key === 'searchText') {
      const beforeAliases = splitAliasColumn(before.aliases);
      const beforeAsStored = buildProductSearchText({
        name: before.name,
        code: before.code,
        spec: before.spec,
        aliases: beforeAliases,
      });
      const expected =
        before.searchText === beforeAsStored
          ? canonicalSearchText({
              name: before.name,
              code: before.code,
              spec: before.spec,
              aliases: beforeAliases,
            })
          : before.searchText;
      keep('searchText', write.searchText === expected);
      continue;
    }
    keep(key, write[key] === before[key]);
  }
  return { data, changed };
}

export function buildProductUpdatePatch(
  before: ProductUpdateBefore,
  dto: ProductUpdateDto,
): ProductUpdatePatch {
  const input = mergeProductInput(before, dto);
  const write: ProductWriteData = {
    ...toProductData(input),
    ...purchasePriceInput(dto.purchasePrice),
  };
  const { data, changed } = diffProductWrite(write, before);
  return { input, data, changed };
}
