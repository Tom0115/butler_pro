import type { BatchDeleteResult, ErrorCode, LogAction, LogModule } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { TransactionRunner } from '../db/write-tx.js';
import type { OperationLogActor, OperationLogWriter } from '../logger/operation-log.js';
import { toDbIds } from '../utils/wire-id.js';
import { withWriteTx } from '../db/write-tx.js';
import {
  batchDeleteLogEntry,
  classifyBatchDeleteRows,
  mergeBatchDeleteSkips,
  rowsFromNames,
  rowsVanishedAfterLock,
  type BatchDeleteSkipEntry,
} from './batch-delete-plan.js';

export interface BatchDeleteSpec {
  prisma: TransactionRunner;
  opLog: OperationLogWriter;
  operator: OperationLogActor;
  ids: string[];
  context: string;
  label: string;
  module: LogModule;
  action: LogAction;
  table: 'brands' | 'units' | 'customers';
  inUseCode: ErrorCode;
  inUseRaceMessage: string;
  listNames: (ids: bigint[]) => Promise<Array<{ id: bigint; name: string }>>;
  inUseReasons: (
    ids: bigint[],
    tx: Prisma.TransactionClient | null,
  ) => Promise<Map<string, string>>;
  deleteRows: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<number>;
}

interface LockedPhase {
  deleted: number;
  candidates: Array<{ id: bigint; name: string }>;
  recheckSkipped: BatchDeleteSkipEntry[];
  vanishedSkipped: BatchDeleteSkipEntry[];
}

export async function runBatchDelete(spec: BatchDeleteSpec): Promise<BatchDeleteResult> {
  const ids = toDbIds(spec.ids);
  const [names, preReasons] = await Promise.all([
    spec.listNames(ids),
    spec.inUseReasons(ids, null),
  ]);
  const pre = classifyBatchDeleteRows(rowsFromNames(ids, names), preReasons);

  return withWriteTx(
    spec.prisma,
    { fk: { code: spec.inUseCode, message: spec.inUseRaceMessage }, context: spec.context },
    async (tx) => {
      const locked = await deleteUnderLock(tx, spec, pre.deletable);
      const skipped = mergeBatchDeleteSkips([
        pre.skipped,
        locked.vanishedSkipped,
        locked.recheckSkipped,
      ]);
      await spec.opLog.log(
        batchDeleteLogEntry({
          operator: spec.operator,
          module: spec.module,
          action: spec.action,
          label: spec.label,
          attempted: ids.length,
          deleted: locked.deleted,
          candidates: locked.candidates,
          skipped,
        }),
        { tx },
      );
      return { deleted: locked.deleted, skipped };
    },
  );
}

async function deleteUnderLock(
  tx: Prisma.TransactionClient,
  spec: BatchDeleteSpec,
  deletable: Array<{ id: bigint; name: string }>,
): Promise<LockedPhase> {
  if (deletable.length === 0) {
    return { deleted: 0, candidates: [], recheckSkipped: [], vanishedSkipped: [] };
  }
  const locked = await lockRowsForDelete(
    tx,
    spec.table,
    deletable.map((d) => d.id),
  );
  const aliveIds = locked.map((r) => r.id);
  const recheck = classifyBatchDeleteRows(locked, await spec.inUseReasons(aliveIds, tx));
  return {
    deleted: await spec.deleteRows(
      tx,
      recheck.deletable.map((r) => r.id),
    ),
    candidates: recheck.deletable,
    recheckSkipped: recheck.skipped,
    vanishedSkipped: rowsVanishedAfterLock(deletable, locked),
  };
}

async function lockRowsForDelete(
  tx: Prisma.TransactionClient,
  table: BatchDeleteSpec['table'],
  ids: bigint[],
): Promise<Array<{ id: bigint; name: string }>> {
  const idList = Prisma.join(ids.map((id) => Prisma.sql`${id}::bigint`));
  return tx.$queryRaw`
    SELECT id, name FROM ${Prisma.raw(table)} WHERE id IN (${idList}) ORDER BY id FOR UPDATE
  `;
}
