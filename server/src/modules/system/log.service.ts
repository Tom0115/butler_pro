import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma-client/client.js';
import type { LogDto, LogListQuery } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  LOG_ACTION_NAMES,
  LOG_MODULE_NAMES,
} from './operation-log.service.js';
import { formatDateTime } from '../../common/utils/date.js';

@Injectable()
export class LogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: LogListQuery) {
    const where: Prisma.OperationLogWhereInput = {
      module: query.module,
      userId: query.userId ? BigInt(query.userId) : undefined,
      createdAt: {
        gte: query.startDate ? new Date(`${query.startDate}T00:00:00`) : undefined,
        lte: query.endDate ? new Date(`${query.endDate}T23:59:59`) : undefined,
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
      moduleName: LOG_MODULE_NAMES[r.module] ?? r.module,
      actionName: LOG_ACTION_NAMES[r.action] ?? r.action,
      targetDesc: r.targetDesc,
      detail: r.detail ? JSON.stringify(r.detail, null, 2) : null,
      ip: r.ip,
      createdAt: formatDateTime(r.createdAt),
    }));
    return { list, total };
  }
}
