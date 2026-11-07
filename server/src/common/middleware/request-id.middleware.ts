import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { requestAls } from '../logger/request-context.js';


export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const requestId = randomUUID().replace(/-/g, '').slice(0, 16);
  res.setHeader('X-Request-Id', requestId);
  requestAls.run({ requestId }, () => next());
}
