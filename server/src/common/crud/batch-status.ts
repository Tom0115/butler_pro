import type { BatchStatusResult, LogAction, LogModule } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import type { TransactionRunner } from '../db/write-tx.js';
import type { OperationLogActor, OperationLogWriter } from '../logger/operation-log.js';
import { toDbIds } from '../utils/wire-id.js';
import { withWriteTx } from '../db/write-tx.js';
import { batchStatusLogEntry, classifyBatchStatusRows, unchangedIds } from './batch-status-plan.js';

export interface BatchStatusSpec {
  prisma: TransactionRunner;
  opLog: OperationLogWriter;
  operator: OperationLogActor;
  ids: string[];
  status: string;
  statusLabel: string;
  context: string;
  label: string;
  module: LogModule;
  action: LogAction;
  markChanged: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<Array<{ id: bigint }>>;
  findExisting: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<Array<{ id: bigint }>>;
}

export async function runBatchStatus(spec: BatchStatusSpec): Promise<BatchStatusResult> {
  const ids = toDbIds(spec.ids);
  return withWriteTx(spec.prisma, { context: spec.context }, async (tx) => {
    const changedRows = await spec.markChanged(tx, ids);
    const changedIds = changedRows.map((r) => r.id);
    const restIds = unchangedIds(ids, changedIds);
    const existingRows = restIds.length === 0 ? [] : await spec.findExisting(tx, restIds);
    const { changed, skipped } = classifyBatchStatusRows(
      ids,
      changedIds,
      existingRows.map((r) => r.id),
    );
    await spec.opLog.log(
      batchStatusLogEntry({
        operator: spec.operator,
        module: spec.module,
        action: spec.action,
        label: spec.label,
        statusLabel: spec.statusLabel,
        status: spec.status,
        changed,
        skipped,
      }),
      { tx },
    );
    return { updated: changed.length, skipped };
  });
}
