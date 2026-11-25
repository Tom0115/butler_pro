import type { LogAction, LogModule } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';

export interface OperationLogEntry {
  userId?: bigint | null;
  username: string;
  module: LogModule;
  action: LogAction;
  targetId?: bigint | null;
  targetDesc?: string | null;
  detail?: unknown;
}

export interface OperationLogWriteOptions {
  tx: Prisma.TransactionClient;
}

export interface OperationLogWriter {
  log(entry: OperationLogEntry, opts?: OperationLogWriteOptions): Promise<unknown>;
}

export type OperationLogActor = { id: bigint; username: string };
