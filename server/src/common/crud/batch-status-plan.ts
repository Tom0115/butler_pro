import {
  BATCH_SKIP_REASON,
  type BatchStatusResult,
  type LogAction,
  type LogModule,
} from '@butler/api-contracts';
import type { OperationLogActor, OperationLogEntry } from '../logger/operation-log.js';
import { toWireId } from '../utils/wire-id.js';

export type BatchStatusSkipEntry = BatchStatusResult['skipped'][number];

export interface BatchStatusClassification {
  changed: string[];
  skipped: BatchStatusSkipEntry[];
}

export interface BatchStatusAuditInput {
  operator: OperationLogActor;
  module: LogModule;
  action: LogAction;
  label: string;
  statusLabel: string;
  status: string;
  changed: string[];
  skipped: BatchStatusSkipEntry[];
}

export function unchangedIds(attempted: bigint[], changed: bigint[]): bigint[] {
  const changedSet = new Set(changed);
  return attempted.filter((id) => !changedSet.has(id));
}

export function classifyBatchStatusRows(
  attempted: bigint[],
  changed: bigint[],
  existing: bigint[],
): BatchStatusClassification {
  const existingSet = new Set(existing);
  return {
    changed: changed.map((id) => toWireId(id)),
    skipped: unchangedIds(attempted, changed).map((id) => ({
      id: toWireId(id),
      reason: existingSet.has(id) ? BATCH_SKIP_REASON.ALREADY : BATCH_SKIP_REASON.MISSING,
    })),
  };
}

export function batchStatusLogEntry(input: BatchStatusAuditInput): OperationLogEntry {
  return {
    userId: input.operator.id,
    username: input.operator.username,
    module: input.module,
    action: input.action,
    targetDesc: `${input.label}批量${input.statusLabel}（${input.changed.length} 个，跳过 ${input.skipped.length} 个）`,
    detail: {
      count: input.changed.length,
      status: input.status,
      ids: input.changed,
      skipped: input.skipped,
    },
  };
}
