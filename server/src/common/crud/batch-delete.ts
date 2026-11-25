import {
  BATCH_DELETE_SKIP_REASON,
  type BatchDeleteResult,
  type ErrorCode,
  type LogAction,
  type LogModule,
} from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { TransactionRunner } from '../db/transaction.js';
import type { OperationLogActor, OperationLogWriter } from '../logger/operation-log.js';
import { withWriteTx } from './write-tx.js';
import { toDbId, toWireId } from '../utils/wire-id.js';

type BatchDeleteSkipEntry = BatchDeleteResult['skipped'][number];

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
    tx?: Prisma.TransactionClient,
  ) => Promise<Map<string, string>>;
  deleteRows: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<number>;
}

export async function runBatchDelete(spec: BatchDeleteSpec): Promise<BatchDeleteResult> {
  const ids = spec.ids.map((id) => toDbId(id));
  const nameOf = new Map((await spec.listNames(ids)).map((r) => [toWireId(r.id), r.name]));
  const inUseById = await spec.inUseReasons(ids);

  const skipped: BatchDeleteSkipEntry[] = [];
  const deletable: Array<{ id: bigint; name: string }> = [];
  for (const id of ids) {
    const wire = toWireId(id);
    const name = nameOf.get(wire);
    if (name === undefined) {
      skipped.push({
        id: wire,
        name: `#${id}`,
        reason: '不存在或已被删除',
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      });
      continue;
    }
    const reason = inUseById.get(wire);
    if (reason !== undefined) {
      skipped.push({ id: wire, name, reason, reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE });
      continue;
    }
    deletable.push({ id, name });
  }

  if (deletable.length === 0) {
    await withWriteTx(spec.prisma, { context: `${spec.context}Empty` }, async (tx) => {
      await spec.opLog.log(
        {
          userId: spec.operator.id,
          username: spec.operator.username,
          module: spec.module,
          action: spec.action,
          targetDesc: `${spec.label}批量删除（0 个，跳过 ${skipped.length} 个）`,
          detail: { attempted: ids.length, deleted: 0, candidates: [], skipped },
        },
        { tx },
      );
    });
    return { deleted: 0, skipped };
  }

  return withWriteTx(
    spec.prisma,
    { fk: { code: spec.inUseCode, message: spec.inUseRaceMessage }, context: spec.context },
    async (tx) => {
      const idList = Prisma.join(deletable.map((d) => Prisma.sql`${d.id}::bigint`));
      const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
        SELECT id, name FROM ${Prisma.raw(spec.table)} WHERE id IN (${idList}) ORDER BY id FOR UPDATE
      `;
      const alive = new Set(locked.map((r) => String(r.id)));
      const vanished: BatchDeleteSkipEntry[] = deletable
        .filter((d) => !alive.has(String(d.id)))
        .map((d) => ({
          id: toWireId(d.id),
          name: d.name,
          reason: '不存在或已被删除',
          reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
        }));
      const aliveIds = locked.map((r) => r.id);
      const inUseNow = await spec.inUseReasons(aliveIds, tx);
      const removable = locked.filter((r) => !inUseNow.has(String(r.id)));
      const inUseSkipped: BatchDeleteSkipEntry[] = locked
        .filter((r) => inUseNow.has(String(r.id)))
        .map((r) => ({
          id: toWireId(r.id),
          name: r.name,
          reason: inUseNow.get(String(r.id)) as string,
          reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE,
        }));
      const deleted = await spec.deleteRows(
        tx,
        removable.map((r) => r.id),
      );
      const allSkipped = [...skipped, ...vanished, ...inUseSkipped];
      await spec.opLog.log(
        {
          userId: spec.operator.id,
          username: spec.operator.username,
          module: spec.module,
          action: spec.action,
          targetDesc: `${spec.label}批量删除（${deleted} 个，跳过 ${allSkipped.length} 个）`,
          detail: {
            attempted: ids.length,
            deleted,
            candidates: removable.map((r) => ({ id: toWireId(r.id), name: r.name })),
            skipped: allSkipped,
          },
        },
        { tx },
      );
      return { deleted, skipped: allSkipped };
    },
  );
}
