import { Injectable } from '@nestjs/common';
import type { LogAction, LogModule } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { logger } from '../../common/logger/index.js';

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

// 操作日志（5.7 operation_logs）：只增不改；写日志失败不影响业务主流程；模块/动作的合法取值与中文名唯一来源 = 契约包 constants.ts（类型层面锁死）。
@Injectable()
export class OperationLogService {
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: OperationLogEntry) {
    try {
      await this.prisma.operationLog.create({
        data: {
          userId: entry.userId ?? null,
          username: entry.username,
          module: entry.module,
          action: entry.action,
          targetId: entry.targetId ?? null,
          targetDesc: entry.targetDesc ?? null,
          detail: entry.detail as never,
          ip: entry.ip ?? null,
        },
      });
    } catch (e) {
      // 吞错是为了「日志写失败不阻断业务」，但「谁没记上」必须留在日志里：只报 message 时，事后查「这笔建档为什么没有留痕」无从下手
      const who = `${entry.module}/${entry.action} ${entry.targetDesc ?? (entry.targetId != null ? `#${entry.targetId}` : '-')}`;
      logger.error(`操作日志写入失败（${who}）：${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
