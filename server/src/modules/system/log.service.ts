import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { LOG_ACTION_NAMES, LOG_MODULE_NAMES } from '@butler/api-contracts';
import type { LogAction, LogDto, LogListQuery, LogModule } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { addDays, beijingDayStart, formatDateTime } from '../../common/utils/date.js';
import { toWireId } from '../../common/utils/wire-id.js';

export const LOG_DETAIL_PREVIEW_MAX = 4_000;

@Injectable()
export class LogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: LogListQuery) {
    const where: Prisma.OperationLogWhereInput = {
      module: query.module,
      userId: query.userId ? BigInt(query.userId) : undefined,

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
      id: toWireId(r.id),
      username: r.username,

      moduleName: LOG_MODULE_NAMES[r.module as LogModule] ?? r.module,
      actionName: LOG_ACTION_NAMES[r.action as LogAction] ?? r.action,
      targetDesc: r.targetDesc,
      detail: previewDetail(r.detail),
      ip: r.ip,
      createdAt: formatDateTime(r.createdAt),
    }));
    return { list, total };
  }
}

function previewDetail(detail: unknown): string | null {
  if (detail == null) return null;
  const text = JSON.stringify(detail, null, 2);
  if (text.length <= LOG_DETAIL_PREVIEW_MAX) return text;
  return `${text.slice(0, LOG_DETAIL_PREVIEW_MAX)}\n…（详情已截断：原始 ${text.length} 字符，完整内容存于该条操作日志的 detail 字段）`;
}
