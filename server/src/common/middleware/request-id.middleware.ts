import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { requestAls } from '../logger/request-context.js';

/**
 * requestId：生成短随机 id，写入响应头 X-Request-Id，
 * 并经 AsyncLocalStorage 贯穿该请求的所有日志（api.md 请求追踪）
 */
export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const requestId = randomUUID().replace(/-/g, '').slice(0, 16);
  res.setHeader('X-Request-Id', requestId);
  requestAls.run({ requestId }, () => next());
}
