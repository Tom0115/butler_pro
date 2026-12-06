import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { logger } from '../../common/logger/logger.js';
import type { OperationLogEntry, OperationLogWriteOptions } from '../../common/logger/operation-log.js';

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
    };

    if (opts?.tx) {
      await opts.tx.operationLog.create({ data });
      return;
    }
    try {
      await this.prisma.operationLog.create({ data });
    } catch (e) {
      logger.error('操作日志写入失败（审计缺痕）', {
        module: entry.module,
        action: entry.action,
        username: entry.username,
        targetId: entry.targetId != null ? String(entry.targetId) : undefined,
        targetDesc: entry.targetDesc ?? undefined,
        err: e,
      });
    }
  }
}
