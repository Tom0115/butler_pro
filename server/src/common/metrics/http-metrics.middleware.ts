import type { NextFunction, Request, Response } from 'express';
import { metrics } from './metrics.js';
import { logger } from '../logger/index.js';


const SLOW_MS = 1000;


const CLIENT_CLOSED_REQUEST = 499;


export function routeLabelOf(req: Request, status: number): string {
  const routePath = (req as Request & { route?: { path?: string } }).route?.path;
  if (routePath) {
    const base = (req.baseUrl ?? '').replace(/\/$/, '');
    return `${base}${routePath}`.slice(0, 120) || 'unknown';
  }
  return status === 404 ? 'not_found' : 'no_route';
}

export function httpMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();
  let recorded = false;

  const record = (status: number) => {

    if (recorded) return;
    recorded = true;

    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const route = routeLabelOf(req, status);
    const method = req.method;
    const statusText = String(status);

    metrics.inc('http_requests_total', { route, method, status: statusText });
    metrics.observe('http_request_duration_ms', ms, { route, method });

    if (status >= 500) metrics.inc('http_requests_5xx_total', { route, method });
    if (ms > SLOW_MS) {
      logger.warn(`慢请求 ${ms.toFixed(0)}ms：${method} ${route} → ${statusText}`);
    }
  };

  res.on('finish', () => record(res.statusCode));

  res.on('close', () => {
    if (!res.writableFinished) record(CLIENT_CLOSED_REQUEST);
  });

  next();
}
