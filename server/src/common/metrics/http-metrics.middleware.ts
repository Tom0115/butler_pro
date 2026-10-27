import type { NextFunction, Request, Response } from 'express';
import { metrics } from './metrics.js';
import { logger } from '../logger/index.js';

/**
 * HTTP 指标采集中间件（2026-10-27 审计修复：从 Interceptor 改为 Middleware）。
 *
 * 为什么必须换层（这是本轮审查的 P0-1）：
 * 原实现在 `MetricsInterceptor` 里用 rxjs `tap({next, error})` 记录，有两个结构性漏洞：
 *
 * 1. **异常路径拿到的是假状态码**。实测（最小 Nest 探针）执行序是
 *    `INTERCEPTOR_ERROR (res.statusCode=200)` → `FILTER_ENTER` → `FILTER_AFTER_SET (500)`，
 *    即拦截器的 error 回调**先于**全局过滤器设状态码执行。`tap` 的 error 分支读到的
 *    `res.statusCode` 恒为 200，于是 `Number(status) >= 500` 永不成立 →
 *    `http_requests_5xx_total` 永远是 0 → alerts.yml 的 `ButlerHighErrorRate` 是死规则。
 * 2. **Guard 的拒绝根本到不了拦截器**。401/403 由 JwtAuthGuard / PermissionsGuard 抛出，
 *    拦截器还没执行；未匹配路由（404）也没有 handler 可拦截。这两类最需要盯的流量
 *    （被扫、token 过期、越权尝试）在指标里完全不可见。
 *
 * 改为 Express 中间件 + `res.on('finish')`：请求**真正写完响应**时才记录，此时
 * - `res.statusCode` 是最终值（过滤器改过之后的）；
 * - `req.route` 已被路由匹配填好（拿得到 `/sale/detail/:id` 这类模板）；
 * 且中间件在所有 Guard/过滤器之外，401/403/404/413 全部收得到。
 *
 * 标签口径不变：**必须是路由模板，不能是原始 URL**（含 id 的 URL 会让 Prometheus
 * 时间序列随数据量线性膨胀——基数爆炸是最常见的生产事故之一）。
 */
const SLOW_MS = 1000;

// 客户端提前断开：响应没写完，nginx 侧口径是 499，这里沿用，便于和网关日志对齐
const CLIENT_CLOSED_REQUEST = 499;

/**
 * 提取"路由模板"作为标签值（低基数）。
 * 必须在响应结束时调用：`req.route` 只在路由匹配成功后才有值。
 * 没有路由模板时按原因区分两类（都是低基数常量，不会膨胀）：
 * - `not_found`：真的没有任何路由匹配（扫描、前端拼错路径）——这是 404 的正常口径；
 * - `no_route`：请求在**进路由之前**就被拒了（bodyParser 的 413 超限 / 400 JSON 语法错）。
 *   这类请求状态码不是 404，混进 `not_found` 会让人误以为在扫路径，故单独一档。
 */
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
