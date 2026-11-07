import type { NextFunction, Request, Response } from 'express';
import { metrics } from '../metrics/metrics.js';
import { logger } from '../logger/index.js';
import { requestAls } from '../logger/request-context.js';













export interface BudgetedRequest {

  deadlineAt?: number;

  budgetMs?: number;
}



export class BudgetExhaustedError extends Error {
  constructor(readonly stage: string) {
    super(`请求预算已耗尽（${stage}）`);
    this.name = 'BudgetExhaustedError';
  }
}


export function requestDeadlineMiddleware(totalMs: number) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const budgeted = req as Request & BudgetedRequest;
    budgeted.deadlineAt = Date.now() + totalMs;
    budgeted.budgetMs = totalMs;


    const ctx = requestAls.getStore();
    if (ctx) ctx.deadlineAt = budgeted.deadlineAt;
    next();
  };
}


export function currentBudgetMs(): number | null {
  const { deadlineAt } = requestAls.getStore() ?? {};
  if (deadlineAt == null) return null;
  return Math.max(0, deadlineAt - Date.now());
}


export function remainingMs(req: Request): number | null {
  const { deadlineAt } = req as Request & BudgetedRequest;
  if (deadlineAt == null) return null;
  return Math.max(0, deadlineAt - Date.now());
}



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


function exhaust(req: Request, stage: string): BudgetExhaustedError {
  metrics.inc('request_budget_exhausted_total', { stage });
  const route = `${req.method ?? '?'} ${req.baseUrl ?? ''}${req.path ?? ''}`;
  logger.warn(`请求预算耗尽，已拒绝（未开始后续工作）：${route} stage=${stage}`);
  return new BudgetExhaustedError(stage);
}
