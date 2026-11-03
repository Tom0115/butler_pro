import type { NextFunction, Request, Response } from 'express';
import { metrics } from '../metrics/metrics.js';
import { logger } from '../logger/index.js';
import { requestAls } from '../logger/request-context.js';

// 请求级预算的唯一时间源（2026-11-03）：
//
// 背景：TimeoutInterceptor 的 45s 是从 `next.handle()` 订阅那一刻开始算的，而 Nest 的执行序是
// **guard → interceptor → handler**——幂等守卫里的 3 次 DB 往返（占位 INSERT / 租约回收 UPDATE /
// findUnique）完全在预算之外。实测最坏组合是「守卫 3×30s(statement_timeout) + handler 45s = 135s」，
// 而浏览器 60s 就放弃了：用户看到超时，服务端还在跑，紧接着的重试撞 in-flight 或回收后重跑。
//
// 现在改成：中间件在**请求进入时**盖一个绝对截止时间，守卫/拦截器/handler 都只看 remainingMs()。
// 预算耗尽后宁可快速拒绝（且**绝不开始新的业务写**），也不让请求在没人收结果的情况下继续占用连接。
// 真正的 SQL 取消仍由 PG 的 statement_timeout=30s 兜底——node-postgres 没有逐查询取消 API，
// 这里保证的是「不再等、不开始新工作」，不是「掐断已发出的查询」。

export interface BudgetedRequest {
  // 绝对截止时间（epoch ms）：本请求最晚可以活到什么时候
  deadlineAt?: number;
  // 出生时的总预算（用于日志/指标口径，不参与判断）
  budgetMs?: number;
}

// 预算耗尽的类型化错误：守卫捕到它回 HTTP 200 + 业务码（与 45s 超时同一出口），
// 不能让它冒成 500「系统繁忙」——那是真 bug 的文案，用户重试也无意义
export class BudgetExhaustedError extends Error {
  constructor(readonly stage: string) {
    super(`请求预算已耗尽（${stage}）`);
    this.name = 'BudgetExhaustedError';
  }
}

// 中间件工厂：totalMs 由配置注入（probe 要把它压到 1ms 才能验这条路径）
export function requestDeadlineMiddleware(totalMs: number) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const budgeted = req as Request & BudgetedRequest;
    budgeted.deadlineAt = Date.now() + totalMs;
    budgeted.budgetMs = totalMs;
    // 同一份截止时间也写进请求上下文（ALS）：DB 层要在**事务内**把它下推给 PG（见 statement-budget.ts），
    // 而事务回调里通常拿不到 req——靠参数透传会把签名污染到十几处调用点
    const ctx = requestAls.getStore();
    if (ctx) ctx.deadlineAt = budgeted.deadlineAt;
    next();
  };
}

// 当前请求的剩余预算（从 ALS 读）：null = 不在请求上下文里（单测、脚本、后台任务），调用方据此直通
export function currentBudgetMs(): number | null {
  const { deadlineAt } = requestAls.getStore() ?? {};
  if (deadlineAt == null) return null;
  return Math.max(0, deadlineAt - Date.now());
}

// 剩余预算（ms）：null = 本请求没有 deadline（单测直调拦截器/守卫、内部调用），调用方据此直通
export function remainingMs(req: Request): number | null {
  const { deadlineAt } = req as Request & BudgetedRequest;
  if (deadlineAt == null) return null;
  return Math.max(0, deadlineAt - Date.now());
}

// 把一次异步调用压进剩余预算：超时只停止等待（被放弃的那一路继续跑完，由语句超时兜底），
// 并在返回前抛 BudgetExhaustedError，让调用方决定「拒绝」而不是「当成没发生」
export async function withBudget<T>(
  req: Request,
  stage: string,
  work: () => Promise<T>,
): Promise<T> {
  const left = remainingMs(req);
  if (left == null) return work();
  if (left <= 0) throw exhaust(req, stage);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(exhaust(req, stage)), left);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// 耗尽口径只有一处：指标 + 一条带路由的 warn（无路由时用 originalUrl 兜底，便于按端点归因）
function exhaust(req: Request, stage: string): BudgetExhaustedError {
  metrics.inc('request_budget_exhausted_total', { stage });
  const route = `${req.method ?? '?'} ${req.baseUrl ?? ''}${req.path ?? ''}`;
  logger.warn(`请求预算耗尽，已拒绝（未开始后续工作）：${route} stage=${stage}`);
  return new BudgetExhaustedError(stage);
}
