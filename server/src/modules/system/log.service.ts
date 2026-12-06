import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { LOG_ACTION_NAMES, LOG_MODULE_NAMES } from '@butler/api-contracts';
import type { LogAction, LogDto, LogListQuery, LogModule } from '@butler/api-contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { beijingDayStart, beijingNextDayStart, formatDateTime } from '../../common/utils/date.js';
import { toWireId, toDbId } from '../../common/utils/wire-id.js';

export const LOG_DETAIL_PREVIEW_MAX = 4_000;

type LogListRow = {
  id: bigint | null;
  username: string;
  module: string;
  action: string;
  targetDesc: string | null;
  detail: unknown;
  createdAt: Date;
  total: bigint | number;
};

@Injectable()
export class LogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: LogListQuery) {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.module) conditions.push(Prisma.sql`module = ${query.module}`);
    if (query.userId) conditions.push(Prisma.sql`user_id = ${toDbId(query.userId)}`);
    if (query.startDate) conditions.push(Prisma.sql`created_at >= ${beijingDayStart(query.startDate)}`);
    if (query.endDate) {
      conditions.push(Prisma.sql`created_at < ${beijingNextDayStart(query.endDate)}`);
    }
    const whereSql = Prisma.join(conditions, ' AND ');
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<LogListRow[]>`
      WITH filtered AS (
        SELECT id, username, module, action, target_desc AS "targetDesc", detail, created_at AS "createdAt"
        FROM operation_logs WHERE ${whereSql}
      ),
      page AS (
        SELECT * FROM filtered ORDER BY id DESC LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      total AS (SELECT count(*)::bigint AS total FROM filtered)
      SELECT t.total, p.id, p.username, p.module, p.action, p."targetDesc", p.detail, p."createdAt"
      FROM total t LEFT JOIN page p ON TRUE ORDER BY p.id DESC
    `;
    const total = Number(rows[0]?.total ?? 0);
    const list: LogDto[] = rows
      .filter((r): r is LogListRow & { id: bigint } => r.id != null)
      .map((r) => ({
        id: toWireId(r.id),
        username: r.username,
        moduleName: LOG_MODULE_NAMES[r.module as LogModule] ?? r.module,
        actionName: LOG_ACTION_NAMES[r.action as LogAction] ?? r.action,
        targetDesc: r.targetDesc,
        detail: previewDetail(r.detail),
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
