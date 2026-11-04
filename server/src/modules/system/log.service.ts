import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { LOG_ACTION_NAMES, LOG_MODULE_NAMES } from '@butler/api-contracts';
import type { LogAction, LogDto, LogListQuery, LogModule } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { addDays, beijingDayStart, formatDateTime } from '../../common/utils/date.js';

// 日志列表的 detail 预览上限（字符，2026-11-04 商品域删除审查 F4）：
// 批量删除的 detail 最坏可达 100KB（200 行 × 7 字段 × 中文字符 3 字节），而列表一页 20 行、
// 前端把每行 detail 直接塞进 <code> 与 title —— 一次批量操作就能让日志页 DOM 膨胀到 MB 级。
// 全量内容仍完整落在 operation_logs.detail（jsonb），这里只裁展示层，并显式标注被截断，
// 避免用户以为「看到的就是全部」（此前「≤32KB 预算」只写在 api.md，代码里没有任何约束）
export const LOG_DETAIL_PREVIEW_MAX = 4_000;

@Injectable()
export class LogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: LogListQuery) {
    const where: Prisma.OperationLogWhereInput = {
      module: query.module,
      userId: query.userId ? BigInt(query.userId) : undefined,
      // createdAt（timestamptz）窗口：东八区日界折算（beijingDayStart）；上界 = 次日零点严格小于，含 end 当天全天（旧 lte 23:59:59 会漏尾秒）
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
      // 模块名：契约包常量 → 原值（module 是开放集合，历史行可能有已退役取值）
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

// 列表预览：超限只留前 LOG_DETAIL_PREVIEW_MAX 字符 + 明确的截断标注。
// 不解析、不重建 JSON —— 前端把这串当文本展示与复制，截断处写明原始长度即可；
// 也刻意不做「结构化裁剪」（比如只留前 3 个 candidates），那会让 detail 的形状随体量不同而变，审计更难读
function previewDetail(detail: unknown): string | null {
  if (detail == null) return null;
  const text = JSON.stringify(detail, null, 2);
  if (text.length <= LOG_DETAIL_PREVIEW_MAX) return text;
  return `${text.slice(0, LOG_DETAIL_PREVIEW_MAX)}\n…（详情已截断：原始 ${text.length} 字符，完整内容存于该条操作日志的 detail 字段）`;
}
