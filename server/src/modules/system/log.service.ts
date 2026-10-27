import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma-client/client.js';
import {
  expandLogModuleFilter,
  LOG_ACTION_NAMES,
  LOG_MODULE_NAMES,
  LOG_MODULE_NAMES_LEGACY,
} from '@butler/api-contracts';
import type { LogAction, LogDto, LogListQuery, LogModule } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { addDays, beijingDayStart, formatDateTime } from '../../common/utils/date.js';

@Injectable()
export class LogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: LogListQuery) {
    const where: Prisma.OperationLogWhereInput = {
      // 改名兜底（2026-10-27 partner→customer）：选「客户」时把历史 partner 行一起捞出来，
      // 与 moduleName 的别名展示同进同退（见 LOG_MODULE_NAMES_LEGACY 注释）
      module: query.module ? { in: expandLogModuleFilter(query.module) } : undefined,
      userId: query.userId ? BigInt(query.userId) : undefined,
      // createdAt（timestamptz）窗口：东八区日界折算（beijingDayStart）；
      // 上界 = 次日零点严格小于，含 end 当天全天（旧 lte 23:59:59 会漏尾秒，坑 72）
      createdAt: {
        gte: query.startDate ? beijingDayStart(query.startDate) : undefined,
        lt: query.endDate ? addDays(beijingDayStart(query.endDate), 1) : undefined,
      },
    };
    const [rows, total] = await Promise.all([
      this.prisma.operationLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.operationLog.count({ where }),
    ]);
    const list: LogDto[] = rows.map((r) => ({
      id: Number(r.id),
      username: r.username,
      // 三级兜底：现行模块名 → 改名前的历史别名 → 原值（开放集合里的未知值）
      moduleName:
        LOG_MODULE_NAMES[r.module as LogModule] ?? LOG_MODULE_NAMES_LEGACY[r.module] ?? r.module,
      actionName: LOG_ACTION_NAMES[r.action as LogAction] ?? r.action,
      targetDesc: r.targetDesc,
      detail: r.detail ? JSON.stringify(r.detail, null, 2) : null,
      ip: r.ip,
      createdAt: formatDateTime(r.createdAt),
    }));
    return { list, total };
  }
}
