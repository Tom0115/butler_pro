import type { NextFunction, Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { requestAls } from '../logger/logger.js';

export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const requestId = randomBytes(8).toString('hex');
  res.setHeader('X-Request-Id', requestId);
  requestAls.run({ requestId }, () => next());
}
