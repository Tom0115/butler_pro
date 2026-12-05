import type { ErrorCode, LogAction, LogModule } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import type { TransactionRunner } from '../db/write-tx.js';
import type {
  OperationLogActor,
  OperationLogEntry,
  OperationLogWriter,
} from '../logger/operation-log.js';
import { BizException } from '../exceptions/biz.exception.js';
import { toDbId } from '../utils/wire-id.js';
import { casDelete, casExpect, type CasDomain } from './cas.js';
import { withWriteTx } from '../db/write-tx.js';

type VersionedRow = { name: string; version: number };

export interface RowDeleteSpec<T extends VersionedRow = VersionedRow> {
  prisma: TransactionRunner & Prisma.TransactionClient;
  opLog: OperationLogWriter;
  operator: OperationLogActor;
  cas: CasDomain;
  id: string;
  version: number;
  context: string;
  label: string;
  module: LogModule;
  action: LogAction;
  snapshot: (before: T) => Record<string, unknown>;
  inUseCode: ErrorCode;
  inUseRaceMessage: string;
  inUseMessage: (reason: string) => string;
  loadBefore: (tx: Prisma.TransactionClient) => Promise<T | null>;
  inUseReason: (tx: Prisma.TransactionClient, id: bigint) => Promise<string | null>;
  deleteRow: (tx: Prisma.TransactionClient, where: { id: bigint; version: number }) => Promise<number>;
}

export interface RowDeleteAuditInput<T extends VersionedRow = VersionedRow> {
  operator: OperationLogActor;
  module: LogModule;
  action: LogAction;
  label: string;
  id: bigint;
  before: T;
  snapshot: Record<string, unknown>;
}

export function rowDeleteLogEntry(input: RowDeleteAuditInput): OperationLogEntry {
  return {
    userId: input.operator.id,
    username: input.operator.username,
    module: input.module,
    action: input.action,
    targetId: input.id,
    targetDesc: `${input.label} ${input.before.name}`,
    detail: { snapshot: input.snapshot },
  };
}

export async function runRowDelete<T extends VersionedRow = VersionedRow>(
  spec: RowDeleteSpec<T>,
): Promise<{ success: true }> {
  const id = toDbId(spec.id);
  return withWriteTx(
    spec.prisma,
    { fk: { code: spec.inUseCode, message: spec.inUseRaceMessage }, context: spec.context },
    (tx) => deleteUnderLock(tx, spec, id),
  );
}

async function deleteUnderLock<T extends VersionedRow = VersionedRow>(
  tx: Prisma.TransactionClient,
  spec: RowDeleteSpec<T>,
  id: bigint,
): Promise<{ success: true }> {
  const before = await spec.loadBefore(tx);
  casExpect(before, spec.cas, spec.version);
  const reason = await spec.inUseReason(tx, id);
  if (reason !== null) {
    throw new BizException(spec.inUseCode, spec.inUseMessage(reason));
  }
  const count = await spec.deleteRow(tx, { id, version: spec.version });
  await casDelete({
    count,
    domain: spec.cas,
    expectedVersion: spec.version,
    reloadVersion: () => spec.loadBefore(spec.prisma),
  });
  await spec.opLog.log(
    rowDeleteLogEntry({
      operator: spec.operator,
      module: spec.module,
      action: spec.action,
      label: spec.label,
      id,
      before,
      snapshot: spec.snapshot(before),
    }),
    { tx },
  );
  return { success: true as const };
}
