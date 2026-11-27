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
  const [nameRows, inUseById] = await Promise.all([spec.listNames(ids), spec.inUseReasons(ids)]);
  const nameOf = new Map(nameRows.map((r) => [toWireId(r.id), r.name]));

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

  return withWriteTx(
    spec.prisma,
    { fk: { code: spec.inUseCode, message: spec.inUseRaceMessage }, context: spec.context },
    async (tx) => {
      let vanished: BatchDeleteSkipEntry[] = [];
      let inUseSkipped: BatchDeleteSkipEntry[] = [];
      let candidates: Array<{ id: string; name: string }> = [];
      let deleted = 0;
      if (deletable.length > 0) {
        const idList = Prisma.join(deletable.map((d) => Prisma.sql`${d.id}::bigint`));
        const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
          SELECT id, name FROM ${Prisma.raw(spec.table)} WHERE id IN (${idList}) ORDER BY id FOR UPDATE
        `;
        const alive = new Set(locked.map((r) => toWireId(r.id)));
        vanished = deletable
          .filter((d) => !alive.has(toWireId(d.id)))
          .map((d) => ({
            id: toWireId(d.id),
            name: d.name,
            reason: '不存在或已被删除',
            reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
          }));
        const aliveIds = locked.map((r) => r.id);
        const inUseNow = await spec.inUseReasons(aliveIds, tx);
        const removable = locked.filter((r) => !inUseNow.has(toWireId(r.id)));
        inUseSkipped = locked
          .filter((r) => inUseNow.has(toWireId(r.id)))
          .map((r) => ({
            id: toWireId(r.id),
            name: r.name,
            reason: inUseNow.get(toWireId(r.id)) as string,
            reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE,
          }));
        deleted = await spec.deleteRows(
          tx,
          removable.map((r) => r.id),
        );
        candidates = removable.map((r) => ({ id: toWireId(r.id), name: r.name }));
      }
      const allSkipped = [...skipped, ...vanished, ...inUseSkipped].sort((a, b) => {
        const aId = toDbId(a.id);
        const bId = toDbId(b.id);
        return aId < bId ? -1 : aId > bId ? 1 : 0;
      });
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
            candidates,
            skipped: allSkipped,
          },
        },
        { tx },
      );
      return { deleted, skipped: allSkipped };
    },
  );
}
