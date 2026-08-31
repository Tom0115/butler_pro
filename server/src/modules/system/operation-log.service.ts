import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { logger } from '../../common/logger/index.js';

/** 操作日志的中文映射（列表展示用；新增动作记得补映射） */
export const LOG_MODULE_NAMES: Record<string, string> = {
  auth: '认证',
  system: '系统',
  product: '基础资料',
  purchase: '采购',
  sale: '销售',
  inventory: '库存',
  fund: '资金',
};

export const LOG_ACTION_NAMES: Record<string, string> = {
  login: '登录',
  login_failed: '登录失败',
  change_password: '修改密码',
  user_create: '新增用户',
  user_update: '编辑用户',
  user_reset_password: '重置用户密码',
  user_toggle_status: '启用/停用用户',
};

export interface OperationLogEntry {
  userId?: bigint | null;
  username: string;
  module: string;
  action: string;
  targetId?: bigint | null;
  targetDesc?: string | null;
  detail?: unknown;
  ip?: string | null;
}

/** 操作日志（5.7 operation_logs）：只增不改；写日志失败不影响业务主流程 */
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
          detail: (entry.detail ?? undefined) as Prisma.InputJsonValue | undefined,
          ip: entry.ip ?? null,
        },
      });
    } catch (e) {
      logger.error(`操作日志写入失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
