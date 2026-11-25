import {
  BATCH_DELETE_SKIP_REASON,
  BATCH_SKIP_REASON,
  type BatchDeleteResult,
  type BatchStatusResult,
  type ErrorCode,
  type LogAction,
  type LogModule,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, casDelete, type CasDomain } from '../../../common/crud/cas.js';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';

type ArchiveRowVersioned = { name: string; status: string; version: number };

export interface ArchiveDeleteSpec<T extends ArchiveRowVersioned = ArchiveRowVersioned> {
  prisma: PrismaService;
  opLog: OperationLogService;
  operator: AuthUser;
  cas: CasDomain;
  id: string;
  version: number;
  context: string;
  label: string;
  module: LogModule;
  action: LogAction;
  inUseCode: ErrorCode;
  inUseRaceMessage: string;
  inUseMessage: (reason: string) => string;
  loadBefore: (tx: Prisma.TransactionClient) => Promise<T | null>;
  snapshot?: (before: T) => Record<string, unknown>;
  inUseReason: (tx: Prisma.TransactionClient, id: bigint) => Promise<string | null>;
  deleteRow: (tx: Prisma.TransactionClient, id: bigint, version: number) => Promise<number>;
  reloadVersion: () => Promise<{ version: number } | null>;
}

export async function runArchiveDelete<T extends ArchiveRowVersioned = ArchiveRowVersioned>(
  spec: ArchiveDeleteSpec<T>,
): Promise<{ success: true }> {
  const id = toDbId(spec.id);
  const result = await withWriteTx(
    spec.prisma,
    { fk: { code: spec.inUseCode, message: spec.inUseRaceMessage }, context: spec.context },
    async (tx) => {
      const before = await spec.loadBefore(tx);
      assertCasVersion(before, spec.cas, spec.version);
      const reason = await spec.inUseReason(tx, id);
      if (reason !== null) {
        throw new BizException(spec.inUseCode, spec.inUseMessage(reason));
      }
      const count = await spec.deleteRow(tx, id, spec.version);
      if (count === 0) return { count: 0 };
      await spec.opLog.log(
        {
          userId: spec.operator.id,
          username: spec.operator.username,
          module: spec.module,
          action: spec.action,
          targetId: id,
          targetDesc: `${spec.label} ${before.name}`,
          detail: spec.snapshot
            ? { snapshot: spec.snapshot(before) }
            : { name: before.name, status: before.status },
        },
        { tx },
      );
      return { count };
    },
  );
  await casDelete({
    count: result.count,
    domain: spec.cas,
    expectedVersion: spec.version,
    reload: spec.reloadVersion,
  });
  return { success: true as const };
}

export interface ArchiveBatchStatusSpec<S extends string = string> {
  prisma: PrismaService;
  opLog: OperationLogService;
  operator: AuthUser;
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

export async function runArchiveBatchStatus<S extends string = string>(
  spec: ArchiveBatchStatusSpec<S>,
): Promise<BatchStatusResult> {
  const ids = spec.ids.map((n) => toDbId(n));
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

type BatchDeleteSkipEntry = BatchDeleteResult['skipped'][number];

export interface ArchiveBatchDeleteSpec {
  prisma: PrismaService;
  opLog: OperationLogService;
  operator: AuthUser;
  ids: string[];
  context: string;
  label: string;
  module: LogModule;
  action: LogAction;
  table: 'brands' | 'units' | 'customers';
  inUseCode: ErrorCode;
  inUseRaceMessage: string;
  listNames: (ids: bigint[]) => Promise<Array<{ id: bigint; name: string }>>;
  inUseReasons: (ids: bigint[]) => Promise<Map<string, string>>;
  recheckInUseReasons: (
    tx: Prisma.TransactionClient,
    aliveIds: bigint[],
  ) => Promise<Map<string, string>>;
  deleteRows: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<number>;
}

export async function runArchiveBatchDelete(
  spec: ArchiveBatchDeleteSpec,
): Promise<BatchDeleteResult> {
  const ids = spec.ids.map((id) => toDbId(id));
  const nameOf = new Map((await spec.listNames(ids)).map((r) => [toWireId(r.id), r.name]));
  const inUseById = await spec.inUseReasons(ids);

  const skipped: BatchDeleteSkipEntry[] = [];
  const deletable: bigint[] = [];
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
    deletable.push(id);
  }

  const attempted = spec.ids.length;

  if (deletable.length === 0) {
    await withWriteTx(spec.prisma, { context: `${spec.context}Empty` }, async (tx) => {
      await spec.opLog.log(
        {
          userId: spec.operator.id,
          username: spec.operator.username,
          module: spec.module,
          action: spec.action,
          targetDesc: `${spec.label}批量删除（0 个，跳过 ${skipped.length} 个）`,
          detail: { attempted, deleted: 0, candidates: [], skipped },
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
      const idList = Prisma.join(deletable.map((id) => Prisma.sql`${id}::bigint`));
      const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
        SELECT id, name FROM ${Prisma.raw(spec.table)} WHERE id IN (${idList}) ORDER BY id FOR UPDATE
      `;
      const alive = new Set(locked.map((r) => String(r.id)));
      const vanished: BatchDeleteSkipEntry[] = deletable
        .filter((id) => !alive.has(String(id)))
        .map((id) => ({
          id: toWireId(id),
          name: nameOf.get(toWireId(id)) ?? `#${id}`,
          reason: '不存在或已被删除',
          reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
        }));
      const aliveIds = locked.map((r) => r.id);
      const inUseNow = aliveIds.length
        ? await spec.recheckInUseReasons(tx, aliveIds)
        : new Map<string, string>();
      const removable = locked.filter((r) => !inUseNow.has(String(r.id)));
      const inUseSkipped: BatchDeleteSkipEntry[] = locked
        .filter((r) => inUseNow.has(String(r.id)))
        .map((r) => ({
          id: toWireId(r.id),
          name: r.name,
          reason: inUseNow.get(String(r.id)) as string,
          reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE,
        }));
      const deleted =
        removable.length > 0 ? await spec.deleteRows(tx, removable.map((r) => r.id)) : 0;
      const allSkipped = [...skipped, ...vanished, ...inUseSkipped];
      await spec.opLog.log(
        {
          userId: spec.operator.id,
          username: spec.operator.username,
          module: spec.module,
          action: spec.action,
          targetDesc: `${spec.label}批量删除（${deleted} 个，跳过 ${allSkipped.length} 个）`,
          detail: {
            attempted,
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
