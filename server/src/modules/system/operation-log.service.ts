import { Injectable } from '@nestjs/common';
import type { LogAction, LogModule } from '@butler/api-contracts';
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
      // 吞错是为了「日志写失败不阻断业务」，但「谁没记上」必须事后可查、可告警（2026-11-03）：
      // ① msg 固定（只有一个字面量，能按字符串搜/配告警规则）② 缺痕明细进 ctx ③ 计数进指标，不靠人翻日志。
      // targetId 是 bigint：直接塞 ctx 会让整行 JSON 序列化失败（serialize 降级成纯文本，正好丢掉明细）。
      metrics.inc('audit_log_write_failures_total', { module: entry.module, action: entry.action });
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
