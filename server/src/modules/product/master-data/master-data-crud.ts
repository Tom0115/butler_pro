import { ERR, LOG_MODULES, type LogAction } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import {
  lockRecheckDeleteGuarded,
  type BatchDeleteSkipEntry,
} from '../../../common/crud/batch-delete-guarded.js';
import { applyBatchStatus, type BatchStatusSkipped } from '../../../common/crud/batch-status.js';
import { assertCasVersion, casDelete, type CasDomain } from '../../../common/crud/cas.js';

type ArchiveRowVersioned = { name: string; status: string; version: number };

export interface ArchiveDeleteSpec {
  prisma: PrismaService;
  opLog: OperationLogService;
  operator: JwtUserPayload;
  cas: CasDomain;
  id: number;
  version: number;
  context: string;
  label: string;
  action: LogAction;
  inUseRaceMessage: string;
  inUseMessage: string;
  loadBefore: (tx: Prisma.TransactionClient) => Promise<ArchiveRowVersioned | null>;
  isReferenced: (tx: Prisma.TransactionClient, id: bigint) => Promise<boolean>;
  deleteRow: (tx: Prisma.TransactionClient, id: bigint, version: number) => Promise<number>;
  reloadVersion: () => Promise<{ version: number } | null>;
}

export async function runArchiveDelete(spec: ArchiveDeleteSpec): Promise<{ success: true }> {
  const id = BigInt(spec.id);
  const result = await withWriteTx(
    spec.prisma,
    { fk: { code: ERR.PRODUCT.IN_USE, message: spec.inUseRaceMessage }, context: spec.context },
    async (tx) => {
      const before = await spec.loadBefore(tx);
      assertCasVersion(before, spec.cas, spec.version);
      if (await spec.isReferenced(tx, id)) {
        throw new BizException(ERR.PRODUCT.IN_USE, spec.inUseMessage);
      }
      const count = await spec.deleteRow(tx, id, spec.version);
      if (count === 0) return { count: 0 };
      await spec.opLog.log(
        {
          userId: BigInt(spec.operator.sub),
          username: spec.operator.username,
          module: LOG_MODULES.PRODUCT,
          action: spec.action,
          targetId: id,
          targetDesc: `${spec.label} ${before.name}`,
          detail: { name: before.name, status: before.status },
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

export interface ArchiveBatchStatusSpec {
  prisma: PrismaService;
  opLog: OperationLogService;
  operator: JwtUserPayload;
  ids: number[];
  status: string;
  statusLabel: string;
  context: string;
  label: string;
  action: LogAction;
  markChanged: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<Array<{ id: bigint }>>;
  findExisting: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<Array<{ id: bigint }>>;
}

export async function runArchiveBatchStatus(
  spec: ArchiveBatchStatusSpec,
): Promise<{ updated: number; skipped: BatchStatusSkipped[] }> {
  const ids = spec.ids.map((n) => BigInt(n));
  return withWriteTx(spec.prisma, { context: spec.context }, async (tx) => {
    const { updated, skipped, changedIds } = await applyBatchStatus({
      ids: spec.ids,
      markChanged: () => spec.markChanged(tx, ids),
      findExisting: (rest) => spec.findExisting(tx, rest),
    });
    await spec.opLog.log(
      {
        userId: BigInt(spec.operator.sub),
        username: spec.operator.username,
        module: LOG_MODULES.PRODUCT,
        action: spec.action,
        targetDesc: `${spec.label}批量${spec.statusLabel}（${changedIds.length} 个）`,
        detail: { count: updated, status: spec.status, ids: changedIds, skipped: skipped.length },
      },
      { tx },
    );
    return { updated, skipped };
  });
}

export interface ArchiveBatchDeleteSpec {
  prisma: PrismaService;
  opLog: OperationLogService;
  operator: JwtUserPayload;
  ids: number[];
  context: string;
  label: string;
  action: LogAction;
  table: 'brands' | 'units';
  inUseRaceMessage: string;
  listNames: (ids: bigint[]) => Promise<Array<{ id: bigint; name: string }>>;
  findReferenced: (ids: bigint[]) => Promise<Set<string>>;
  refCheck: (tx: Prisma.TransactionClient, aliveIds: bigint[]) => Promise<Map<string, string>>;
  deleteRows: (tx: Prisma.TransactionClient, ids: bigint[]) => Promise<number>;
}

export async function runArchiveBatchDelete(
  spec: ArchiveBatchDeleteSpec,
): Promise<{ deleted: number; skipped: BatchDeleteSkipEntry[] }> {
  const ids = spec.ids.map((id) => BigInt(id));
  const nameOf = new Map((await spec.listNames(ids)).map((r) => [String(r.id), r.name]));
  const referencedIds = await spec.findReferenced(ids);

  const skipped: BatchDeleteSkipEntry[] = [];
  const deletable: bigint[] = [];
  for (const id of spec.ids) {
    const name = nameOf.get(String(id));
    if (name === undefined) {
      skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      continue;
    }
    if (referencedIds.has(String(id))) {
      skipped.push({ id, name, reason: '已被商品引用' });
      continue;
    }
    deletable.push(BigInt(id));
  }

  const attempted = spec.ids.length;
  let deleted = 0;
  let finalSkipped = skipped;

  if (deletable.length > 0) {
    const outcome = await withWriteTx(
      spec.prisma,
      { fk: { code: ERR.PRODUCT.IN_USE, message: spec.inUseRaceMessage }, context: spec.context },
      async (tx) => {
        const guard = await lockRecheckDeleteGuarded(tx, {
          table: spec.table,
          ids: deletable,
          refCheck: spec.refCheck,
          deleteRows: spec.deleteRows,
        });
        const allSkipped = [...skipped, ...guard.recheckSkipped];
        await spec.opLog.log(
          {
            userId: BigInt(spec.operator.sub),
            username: spec.operator.username,
            module: LOG_MODULES.PRODUCT,
            action: spec.action,
            targetDesc: `${spec.label}批量删除（${guard.count} 个，跳过 ${allSkipped.length} 个）`,
            detail: {
              attempted,
              deleted: guard.count,
              candidates: guard.candidates,
              skipped: allSkipped,
            },
          },
          { tx },
        );
        return { count: guard.count, skipped: allSkipped };
      },
    );
    deleted = outcome.count;
    finalSkipped = outcome.skipped;
  } else {
    await withWriteTx(spec.prisma, { context: `${spec.context}Empty` }, async (tx) => {
      await spec.opLog.log(
        {
          userId: BigInt(spec.operator.sub),
          username: spec.operator.username,
          module: LOG_MODULES.PRODUCT,
          action: spec.action,
          targetDesc: `${spec.label}批量删除（0 个，跳过 ${skipped.length} 个）`,
          detail: { attempted, deleted: 0, candidates: [], skipped },
        },
        { tx },
      );
    });
  }

  return { deleted, skipped: finalSkipped };
}
