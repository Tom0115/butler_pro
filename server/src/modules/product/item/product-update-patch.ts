import type { ProductStatus, ProductUpdateDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec } from '../../../common/utils/money.js';
import { buildSearchText } from '../../../common/utils/search-text.js';
import {
  canonicalAliases,
  canonicalSearchText,
  purchasePriceInput,
  splitAliasColumn,
  toProductData,
  type ProductEditableInput,
} from './product-shared.js';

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

type ProductWriteData = ReturnType<typeof toProductData> & { purchasePrice?: string | null };

export interface ProductUpdatePatch {
  input: ProductEditableInput;
  data: Record<string, unknown>;
  changed: string[];
  dupKey: string;
}

export function idEquals(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  return BigInt(a as number | bigint) === BigInt(b as number | bigint);
}

export function moneyEquals(a: unknown, b: unknown): boolean {
  const an = a == null ? null : String(a);
  const bn = b == null ? null : String(b);
  if (an === null || bn === null) return an === null && bn === null;
  return dec(an).equals(dec(bn));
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
        ? dto.categoryId
        : before.categoryId != null
          ? Number(before.categoryId)
          : null,
    brandId:
      dto.brandId !== undefined
        ? dto.brandId
        : before.brandId != null
          ? Number(before.brandId)
          : null,
    unitId: dto.unitId !== undefined ? dto.unitId : Number(before.unitId),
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

const TEXT_KEYS = ['code', 'name', 'spec', 'status', 'remark'] as const;
const ID_KEYS = ['categoryId', 'brandId', 'unitId'] as const;
const MONEY_KEYS = ['salePrice', 'minStock', 'maxStock'] as const;
const DERIVED_KEYS = ['searchText', 'dupKey', 'nameNorm', 'specNorm'] as const;

function collectProductChanges(
  write: ProductWriteData,
  before: ProductUpdateBefore,
): { data: Record<string, unknown>; changed: string[] } {
  const data: Record<string, unknown> = {};
  const changed: string[] = [];
  const w = write as unknown as Record<string, unknown>;
  const b = before as unknown as Record<string, unknown>;
  const keep = (key: string, equal: boolean) => {
    if (!equal) {
      data[key] = w[key];
      changed.push(key);
    }
  };
  for (const key of TEXT_KEYS) keep(key, w[key] === b[key]);
  keep(
    'aliases',
    canonicalAliases(splitAliasColumn(w.aliases as string | null)).join('\u0001') ===
      canonicalAliases(splitAliasColumn(b.aliases as string | null)).join('\u0001'),
  );
  for (const key of ID_KEYS) keep(key, idEquals(w[key], b[key]));
  for (const key of MONEY_KEYS) keep(key, moneyEquals(w[key], b[key]));
  if ('purchasePrice' in w) keep('purchasePrice', moneyEquals(w.purchasePrice, before.purchasePrice));
  for (const key of DERIVED_KEYS) {
    if (key === 'searchText') {
      const beforeAliases = splitAliasColumn(before.aliases);
      const beforeAsStored = buildSearchText({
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
      if (w.searchText !== expected) {
        data.searchText = w.searchText;
        changed.push('searchText');
      }
      continue;
    }
    if (w[key] !== b[key]) {
      data[key] = w[key];
      changed.push(key);
    }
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
  const { data, changed } = collectProductChanges(write, before);
  return { input, data, changed, dupKey: write.dupKey };
}
