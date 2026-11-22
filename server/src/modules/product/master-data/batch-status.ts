import { BATCH_SKIP_REASON, type BatchSkipReason } from '@butler/api-contracts';
import { toWireId } from '../../../common/utils/wire-id.js';

export type BatchStatusSkipReason = BatchSkipReason;

export interface BatchStatusSkipped {
  id: number;
  reason: BatchStatusSkipReason;
}

export interface BatchStatusSpec {
  ids: number[];
  markChanged: () => Promise<Array<{ id: bigint }>>;
  findExisting: (ids: bigint[]) => Promise<Array<{ id: bigint }>>;
}

export interface BatchStatusOutcome {
  updated: number;
  skipped: BatchStatusSkipped[];
  changedIds: number[];
}

export async function applyBatchStatus(spec: BatchStatusSpec): Promise<BatchStatusOutcome> {
  const rows = await spec.markChanged();
  const changedIds = rows.map((r) => toWireId(r.id));
  const changedSet = new Set(changedIds);
  const rest = spec.ids.filter((id) => !changedSet.has(id));
  const existing = rest.length > 0 ? await spec.findExisting(rest.map((n) => BigInt(n))) : [];
  const existingSet = new Set(existing.map((r) => toWireId(r.id)));
  const skipped: BatchStatusSkipped[] = rest.map((id) => ({
    id,
    reason: existingSet.has(id) ? BATCH_SKIP_REASON.ALREADY : BATCH_SKIP_REASON.MISSING,
  }));
  return { updated: changedIds.length, skipped, changedIds };
}
