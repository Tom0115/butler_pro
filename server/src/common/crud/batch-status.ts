import type { BatchStatusResult, LogAction, LogModule } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import type { TxErrorMap } from '../prisma/translate-db-error.js';
import type { TransactionRunner } from '../db/write-tx.js';
import type {
  OperationLogActor,
  OperationLogEntry,
  OperationLogWriter,
} from '../logger/operation-log.js';
import { toDbIds } from '../utils/wire-id.js';
import { withWriteTx } from '../db/write-tx.js';
import {
  batchStatusLogEntry,
  classifyBatchStatusRows,
  type BatchStatusClassification,
  unchangedIds,
} from './batch-status-plan.js';

export interface BatchStatusBaseSpec {
  prisma: TransactionRunner;
  opLog: OperationLogWriter;
  operator: OperationLogActor;
  ids: string[];
  context: string;
  beforeWrite?: (tx: Prisma.TransactionClient) => Promise<void>;
  errorMap?: TxErrorMap;
  markChanged: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<Array<{ id: bigint }>>;
  findExisting: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<Array<{ id: bigint }>>;
}

export interface BatchStatusDefaultLogSpec {
  status: string;
  statusLabel: string;
  label: string;
  module: LogModule;
  action: LogAction;
}

export interface BatchStatusLogOverrideSpec {
  logEntry: (outcome: BatchStatusClassification) => OperationLogEntry;
}

export type BatchStatusSpec = BatchStatusBaseSpec &
  (BatchStatusDefaultLogSpec | BatchStatusLogOverrideSpec);

function buildLogEntry(spec: BatchStatusSpec, outcome: BatchStatusClassification): OperationLogEntry {
  if ('logEntry' in spec) {
    return spec.logEntry(outcome);
  }
  return batchStatusLogEntry({
    operator: spec.operator,
    module: spec.module,
    action: spec.action,
    label: spec.label,
    statusLabel: spec.statusLabel,
    status: spec.status,
    changed: outcome.changed,
    skipped: outcome.skipped,
  });
}

export async function runBatchStatus(spec: BatchStatusSpec): Promise<BatchStatusResult> {
  const ids = toDbIds(spec.ids);
  return withWriteTx(
    spec.prisma,
    { ...(spec.errorMap ?? {}), context: spec.context },
    async (tx) => {
      await spec.beforeWrite?.(tx);
      const changedRows = await spec.markChanged(tx, ids);
      const changedIds = changedRows.map((r) => r.id);
      const restIds = unchangedIds(ids, changedIds);
      const existingRows = restIds.length === 0 ? [] : await spec.findExisting(tx, restIds);
      const classification = classifyBatchStatusRows(
        ids,
        changedIds,
        existingRows.map((r) => r.id),
      );
      await spec.opLog.log(buildLogEntry(spec, classification), { tx });
      return { updated: classification.changed.length, skipped: classification.skipped };
    },
  );
}
