import { UNIT_UPDATE_FIELDS, type UnitStatus } from '@butler/api-contracts';
import { diffFields, type EntityDiff } from './entity-diff';

export interface UnitBaseline {
  readonly name: string;
  readonly status: UnitStatus;
}

export interface UnitFormValues {
  readonly name: string;
  readonly status: UnitStatus;
}

export interface UnitPatch {
  name?: string;
  status?: UnitStatus;
}

export function buildUnitPatch(
  baseline: UnitBaseline,
  form: UnitFormValues,
): EntityDiff<UnitPatch> {
  const next: UnitBaseline = {
    name: form.name.trim(),
    status: form.status,
  };
  const { patch, changed } = diffFields(UNIT_UPDATE_FIELDS, next, baseline);
  return { patch: patch as UnitPatch, changed };
}
