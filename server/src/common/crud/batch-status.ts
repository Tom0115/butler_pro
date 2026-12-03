import {
  BATCH_SKIP_REASON,
  type BatchStatusResult,
  type LogAction,
  type LogModule,
} from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import type { TransactionRunner } from '../db/transaction.js';
import type { OperationLogActor, OperationLogWriter } from '../logger/operation-log.js';
import { withWriteTx } from './write-tx.js';
import { toDbId, toWireId } from '../utils/wire-id.js';

export interface BatchStatusSpec<S extends string = string> {
  prisma: TransactionRunner;
  opLog: OperationLogWriter;
  operator: OperationLogActor;
  ids: string[];
  status: S;
  statusLabel: string;
  context: string;
  label: string;
  module: LogModule;
  action: LogAction;
  markChanged: (
    tx: Prisma.TransactionClient,
    ids: bigint[],
    status: S,
  ) => Promise<Array<{ id: bigint }>>;
  findExisting: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<Array<{ id: bigint }>>;
}

export async function runBatchStatus<S extends string = string>(
  spec: BatchStatusSpec<S>,
): Promise<BatchStatusResult> {
  const ids = [...new Set(spec.ids.map((n) => toDbId(n)))].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return withWriteTx(spec.prisma, { context: spec.context }, async (tx) => {
    const changedRows = await spec.markChanged(tx, ids, spec.status);
    const changedIds = changedRows.map((r) => toWireId(r.id));
    const changedSet = new Set(changedRows.map((r) => r.id));
    const restIds = ids.filter((id) => !changedSet.has(id));
    const existingSet = new Set(
      restIds.length > 0
        ? (await spec.findExisting(tx, restIds)).map((r) => r.id)
        : [],
    );
    const skipped = restIds.map((id) => ({
      id: toWireId(id),
      reason: existingSet.has(id) ? BATCH_SKIP_REASON.ALREADY : BATCH_SKIP_REASON.MISSING,
    }));
    await spec.opLog.log(
      {
        userId: spec.operator.id,
        username: spec.operator.username,
        module: spec.module,
        action: spec.action,
        targetDesc: `${spec.label}批量${spec.statusLabel}（${changedIds.length} 个，跳过 ${skipped.length} 个）`,
        detail: { count: changedIds.length, status: spec.status, ids: changedIds, skipped },
      },
      { tx },
    );
    return { updated: changedIds.length, skipped };
  });
}
