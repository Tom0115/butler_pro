import { UNIT_UPDATE_FIELDS, normalizeForDup } from '@butler/api-contracts';
import type { UnitUpdateDto } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { type CasPatch } from '../../../common/crud/cas.js';
import { changedFields } from '../../../common/crud/changed-fields.js';

export type UnitUpdateField = (typeof UNIT_UPDATE_FIELDS)[number];

export type UnitUpdateBefore = {
  name: string;
  status: string;
};

export type UnitUpdatePlan = {
  patch: CasPatch<Prisma.UnitUpdateManyMutationInput>;
  changedFields: UnitUpdateField[];
};

export function planUnitUpdate(dto: UnitUpdateDto, before: UnitUpdateBefore): UnitUpdatePlan {
  const changedSet = changedFields(UNIT_UPDATE_FIELDS, dto, before);
  const patch: CasPatch<Prisma.UnitUpdateManyMutationInput> = {};
  const name = dto.name;
  if (name !== undefined && changedSet.has('name')) {
    patch.name = name;
    patch.nameNorm = normalizeForDup(name);
  }
  if (dto.status !== undefined && changedSet.has('status')) patch.status = dto.status;
  return {
    patch,
    changedFields: UNIT_UPDATE_FIELDS.filter((field) => changedSet.has(field)),
  };
}
