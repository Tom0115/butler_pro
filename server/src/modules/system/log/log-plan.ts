import { Prisma } from '../../../generated/prisma-client/client.js';
import {
  LOG_ACTION_NAMES,
  LOG_MODULE_NAMES,
  type LogAction,
  type LogDto,
  type LogListQuery,
  type LogModule,
} from '@butler/api-contracts';
import { beijingDayStart, beijingNextDayStart, formatDateTime } from '../../../common/utils/date.js';
import { toDbId, toWireId } from '../../../common/utils/wire-id.js';

export const LOG_DETAIL_PREVIEW_MAX = 4_000;

export type LogListRow = {
  id: bigint | null;
  username: string;
  module: string;
  action: string;
  targetDesc: string | null;
  detail: unknown;
  createdAt: Date;
  total: bigint | number;
};

export function logListConditions(query: LogListQuery): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.module) conditions.push(Prisma.sql`module = ${query.module}`);
  if (query.userId) conditions.push(Prisma.sql`user_id = ${toDbId(query.userId)}`);
  if (query.startDate) {
    conditions.push(Prisma.sql`created_at >= ${beijingDayStart(query.startDate)}`);
  }
  if (query.endDate) {
    conditions.push(Prisma.sql`created_at < ${beijingNextDayStart(query.endDate)}`);
  }
  return conditions;
}

export function previewDetail(detail: unknown): string | null {
  if (detail == null) return null;
  const text = JSON.stringify(detail, null, 2);
  if (text.length <= LOG_DETAIL_PREVIEW_MAX) return text;
  return `${text.slice(0, LOG_DETAIL_PREVIEW_MAX)}\n…（详情已截断：原始 ${text.length} 字符，完整内容存于该条操作日志的 detail 字段）`;
}

export function toLogDto(r: {
  id: bigint;
  username: string;
  module: string;
  action: string;
  targetDesc: string | null;
  detail: unknown;
  createdAt: Date;
}): LogDto {
  return {
    id: toWireId(r.id),
    username: r.username,
    moduleName: LOG_MODULE_NAMES[r.module as LogModule] ?? r.module,
    actionName: LOG_ACTION_NAMES[r.action as LogAction] ?? r.action,
    targetDesc: r.targetDesc,
    detail: previewDetail(r.detail),
    createdAt: formatDateTime(r.createdAt),
  };
}
