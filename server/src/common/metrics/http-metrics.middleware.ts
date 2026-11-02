import type { NextFunction, Request, Response } from 'express';
import { metrics } from './metrics.js';
import { logger } from '../logger/index.js';

// HTTP 指标必须用 Express 中间件 + res.on('finish')：拦截器收不到 401/403/404，异常路径 statusCode 还是 200（5xx 恒 0）；标签用路由模板防基数爆炸
const SLOW_MS = 1000;

// 客户端提前断开：响应没写完，nginx 侧口径是 499，这里沿用，便于和网关日志对齐
const CLIENT_CLOSED_REQUEST = 499;

// 取路由模板做低基数标签（须在响应结束时调，req.route 才有值）；无模板时分 not_found（真没路由）与 no_route（进路由前被 413/400 拒）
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
    // finish 与 close 可能都触发（close 在 finish 之后必发），只记一次
    if (recorded) return;
    recorded = true;

    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const route = routeLabelOf(req, status);
    const method = req.method;
    const statusText = String(status);

    metrics.inc('http_requests_total', { route, method, status: statusText });
    metrics.observe('http_request_duration_ms', ms, { route, method });
    // 5xx 单独计数：告警按它算比率（分母是 http_requests_total）
    if (status >= 500) metrics.inc('http_requests_5xx_total', { route, method });
    if (ms > SLOW_MS) {
      logger.warn(`慢请求 ${ms.toFixed(0)}ms：${method} ${route} → ${statusText}`);
    }
  };

  res.on('finish', () => record(res.statusCode));
  // 客户端中途断开（用户关页面/网络断/网关超时）：响应永远不会 finish，
  // 不记就会让这类请求从指标里静默消失（它们恰恰是"慢到被放弃"的证据）
  res.on('close', () => {
    if (!res.writableFinished) record(CLIENT_CLOSED_REQUEST);
  });

  next();
}
