import {
  BATCH_DELETE_SKIP_REASON,
  type BatchDeleteResult,
  type LogAction,
  type LogModule,
} from '@butler/api-contracts';
import type { OperationLogActor, OperationLogEntry } from '../logger/operation-log.js';
import { toDbId, toWireId } from '../utils/wire-id.js';

export type BatchDeleteSkipEntry = BatchDeleteResult['skipped'][number];

export const BATCH_DELETE_MISSING_REASON = '不存在或已被删除';

export interface BatchDeleteRow {
  id: bigint;
  name: string | null;
}

export interface BatchDeleteClassification {
  deletable: Array<{ id: bigint; name: string }>;
  skipped: BatchDeleteSkipEntry[];
}

export interface BatchDeleteAuditInput {
  operator: OperationLogActor;
  module: LogModule;
  action: LogAction;
  label: string;
  attempted: number;
  deleted: number;
  candidates: Array<{ id: bigint; name: string }>;
  skipped: BatchDeleteSkipEntry[];
}

export function toDbIds(ids: string[]): bigint[] {
  return [...new Set(ids)].map((id) => toDbId(id)).sort(compareDbId);
}

export function rowsFromNames(
  ids: bigint[],
  names: Array<{ id: bigint; name: string }>,
): BatchDeleteRow[] {
  const nameOf = new Map(names.map((r) => [r.id, r.name]));
  return ids.map((id) => ({ id, name: nameOf.get(id) ?? null }));
}

export function classifyBatchDeleteRows(
  rows: BatchDeleteRow[],
  reasons: Map<string, string>,
): BatchDeleteClassification {
  const deletable: BatchDeleteClassification['deletable'] = [];
  const skipped: BatchDeleteSkipEntry[] = [];
  for (const row of rows) {
    const wire = toWireId(row.id);
    if (row.name === null) {
      skipped.push({
        id: wire,
        name: `#${row.id}`,
        reason: BATCH_DELETE_MISSING_REASON,
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      });
      continue;
    }
    const reason = reasons.get(wire);
    if (reason !== undefined) {
      skipped.push({
        id: wire,
        name: row.name,
        reason,
        reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE,
      });
      continue;
    }
    deletable.push({ id: row.id, name: row.name });
  }
  return { deletable, skipped };
}

export function rowsVanishedAfterLock(
  deletable: Array<{ id: bigint; name: string }>,
  locked: Array<{ id: bigint; name: string }>,
): BatchDeleteSkipEntry[] {
  const alive = new Set(locked.map((r) => r.id));
  return deletable
    .filter((d) => !alive.has(d.id))
    .map((d) => ({
      id: toWireId(d.id),
      name: d.name,
      reason: BATCH_DELETE_MISSING_REASON,
      reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
    }));
}

export function mergeBatchDeleteSkips(groups: BatchDeleteSkipEntry[][]): BatchDeleteSkipEntry[] {
  return groups.flat().sort((a, b) => compareDbId(toDbId(a.id), toDbId(b.id)));
}

export function batchDeleteLogEntry(input: BatchDeleteAuditInput): OperationLogEntry {
  return {
    userId: input.operator.id,
    username: input.operator.username,
    module: input.module,
    action: input.action,
    targetDesc: `${input.label}批量删除（${input.deleted} 个，跳过 ${input.skipped.length} 个）`,
    detail: {
      attempted: input.attempted,
      deleted: input.deleted,
      candidates: input.candidates.map((c) => ({ id: toWireId(c.id), name: c.name })),
      skipped: input.skipped,
    },
  };
}

function compareDbId(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
