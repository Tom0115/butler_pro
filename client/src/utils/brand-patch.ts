import { BRAND_UPDATE_FIELDS, type BrandStatus } from '@butler/api-contracts';
import { diffFields, type EntityDiff } from './entity-diff';

export interface BrandBaseline {
  readonly name: string;
  readonly remark: string | null;
  readonly status: BrandStatus;
}

export interface BrandFormValues {
  readonly name: string;
  readonly remark: string;
  readonly status: BrandStatus;
}

export interface BrandPatch {
  name?: string;
  remark?: string | null;
  status?: BrandStatus;
}

export function buildBrandPatch(
  baseline: BrandBaseline,
  form: BrandFormValues,
): EntityDiff<BrandPatch> {
  const remark = form.remark.trim();
  const next: BrandBaseline = {
    name: form.name.trim(),
    remark: remark === '' ? null : remark,
    status: form.status,
  };
  const { patch, changed } = diffFields(BRAND_UPDATE_FIELDS, next, baseline);
  return { patch: patch as BrandPatch, changed };
}
