import { BRAND_UPDATE_FIELDS, normalizeForDup } from '@butler/api-contracts';
import type { BrandUpdateDto } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { type CasPatch } from '../../../common/crud/cas.js';
import { changedFields } from '../../../common/crud/changed-fields.js';
import { buildBrandSearchText } from './brand-search-text.js';

export type BrandUpdateField = (typeof BRAND_UPDATE_FIELDS)[number];

export type BrandUpdateBefore = {
  name: string;
  status: string;
  remark: string | null;
};

export type BrandUpdatePlan = {
  patch: CasPatch<Prisma.BrandUpdateManyMutationInput>;
  changedFields: BrandUpdateField[];
};

export function brandDerivedColumns(name: string): { nameNorm: string; searchText: string } {
  return {
    nameNorm: normalizeForDup(name),
    searchText: buildBrandSearchText(name),
  };
}

export function planBrandUpdate(dto: BrandUpdateDto, before: BrandUpdateBefore): BrandUpdatePlan {
  const changedSet = changedFields(BRAND_UPDATE_FIELDS, dto, before);
  const patch: CasPatch<Prisma.BrandUpdateManyMutationInput> = {};
  const name = dto.name;
  if (name !== undefined && changedSet.has('name')) {
    patch.name = name;
    const derived = brandDerivedColumns(name);
    patch.nameNorm = derived.nameNorm;
    patch.searchText = derived.searchText;
  }
  if (dto.status !== undefined && changedSet.has('status')) patch.status = dto.status;
  if (dto.remark !== undefined && changedSet.has('remark')) patch.remark = dto.remark;
  return {
    patch,
    changedFields: BRAND_UPDATE_FIELDS.filter((field) => changedSet.has(field)),
  };
}
