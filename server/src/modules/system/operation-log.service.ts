import { Injectable } from '@nestjs/common';
import type { LogAction, LogModule } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { logger } from '../../common/logger/index.js';
import { metrics } from '../../common/metrics/metrics.js';

export interface OperationLogEntry {
  userId?: bigint | null;
  username: string;
  module: LogModule;
  action: LogAction;
  targetId?: bigint | null;
  targetDesc?: string | null;
  detail?: unknown;
  ip?: string | null;
}


export interface OperationLogWriteOptions {
  tx: Prisma.TransactionClient;
}


@Injectable()
export class OperationLogService {
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: OperationLogEntry, opts?: OperationLogWriteOptions) {
    const data = {
      userId: entry.userId ?? null,
      username: entry.username,
      module: entry.module,
      action: entry.action,
      targetId: entry.targetId ?? null,
      targetDesc: entry.targetDesc ?? null,
      detail: entry.detail as never,
      ip: entry.ip ?? null,
    };




    if (opts?.tx) {
      await opts.tx.operationLog.create({ data });
      return;
    }
    try {
      await this.prisma.operationLog.create({ data });
    } catch (e) {



      metrics.inc('audit_log_write_failures_total', {
        module: entry.module,
        action: entry.action,
      });
      logger.error('操作日志写入失败（审计缺痕）', {
        module: entry.module,
        action: entry.action,
        username: entry.username,
        targetId: entry.targetId != null ? String(entry.targetId) : undefined,
        targetDesc: entry.targetDesc ?? undefined,
        ip: entry.ip ?? undefined,
        err: e,
      });
    }
  }
}
