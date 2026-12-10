import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { LogDto, LogListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { pagedListSql, shapePagedList } from '../../../common/db/page-query.js';
import { logListConditions, toLogDto, type LogListRow } from './log-plan.js';

const LOG_LIST_SELECT = Prisma.sql`id, username, module, action, target_desc AS "targetDesc", detail, created_at AS "createdAt"`;

@Injectable()
export class LogQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: LogListQuery): Promise<{ list: LogDto[]; total: number }> {
    const whereSql = Prisma.join(logListConditions(query), ' AND ');
    const rows = await this.prisma.$queryRaw<LogListRow[]>(
      pagedListSql({
        select: LOG_LIST_SELECT,
        from: Prisma.sql`operation_logs`,
        where: whereSql,
        orderBy: Prisma.sql`id DESC`,
        outerOrderBy: Prisma.sql`p.id DESC`,
        page: query.page,
        pageSize: query.pageSize,
      }),
    );
    return shapePagedList(rows, toLogDto);
  }
}
