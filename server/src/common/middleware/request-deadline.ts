import type { NextFunction, Request, Response } from 'express';
import { requestAls } from '../logger/request-context.js';

export interface BudgetedRequest {

  deadlineAt?: number;

  budgetMs?: number;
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
