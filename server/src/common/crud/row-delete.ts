import type { ErrorCode, LogAction, LogModule } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import type { TransactionRunner } from '../db/transaction.js';
import type { OperationLogActor, OperationLogWriter } from '../logger/operation-log.js';
import { BizException } from '../exceptions/biz.exception.js';
import { withWriteTx } from './write-tx.js';
import { assertCasVersion, casDelete, type CasDomain } from './cas.js';
import { toDbId } from '../utils/wire-id.js';

type VersionedRow = { name: string; status: string; version: number };

export interface RowDeleteSpec<T extends VersionedRow = VersionedRow> {
  prisma: TransactionRunner;
  opLog: OperationLogWriter;
  operator: OperationLogActor;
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

export async function runRowDelete<T extends VersionedRow = VersionedRow>(
  spec: RowDeleteSpec<T>,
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
