import type { ProductStatus } from '@butler/api-contracts';
import { moneyText } from '../../../../common/utils/money.js';
import { buildSearchText } from '../../../../common/utils/search-text.js';
import { dupKeyOf } from './product-duplicate.js';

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
