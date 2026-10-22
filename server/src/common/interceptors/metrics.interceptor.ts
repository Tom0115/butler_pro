import {
  CallHandler,
  ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import type { Request, Response } from 'express';
import { metrics } from '../metrics/metrics.js';
import { logger } from '../logger/index.js';

/**
 * HTTP 指标与慢请求日志（2026-10-22 审计：补可观测性）。
 *
 * 三件事：
 * 1. **指标**：`http_requests_total{route,method,status}` 与
 *    `http_request_duration_ms{route,method}`（直方图），供 `/api/metrics` 抓取。
 * 2. **慢请求日志**：超过 SLOW_MS 的请求打 warn（带 method/route/耗时/requestId）。
 *    "系统变慢"最怕的是**没有单条记录**——事后只能猜。有这条日志就能直接定位到接口。
 * 3. **错误计数**：5xx 单独计数，配合告警阈值（错误率突增）。
 *
 * **标签必须是路由模板，不能是原始 URL**：`/api/sale/detail/123` 里的 id 若进标签，
 * 时间序列会随数据量线性膨胀（Prometheus 基数爆炸，是最常见的生产事故之一）。
 * 这里优先用 Nest 解析出的 route path（`req.route.path`，挂载前缀由 baseUrl 拼）；
 * 拿不到时退化为 `'unknown'` 而不是原 URL。
 */
const SLOW_MS = 1000;

/** 提取"路由模板"作为标签值（低基数） */
function routeOf(req: Request): string {
  // Express 在路由匹配后把模板挂在 req.route.path（如 '/sale/detail/:id'）
  const routePath = (req as Request & { route?: { path?: string } }).route?.path;
  if (routePath) {
    const base = (req.baseUrl ?? '').replace(/\/$/, '');
    return `${base}${routePath}`.slice(0, 120) || 'unknown';
  }
  // 未匹配到路由（404）：不做标签维度，统一归到 not_found
  return 'not_found';
}

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = ctx.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const startedAt = process.hrtime.bigint();

    const record = () => {
      const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
      // 路由在 handler 执行后才一定可用（404/异常路径也能拿到 not_found）
      const route = routeOf(req);
      const method = req.method;
      const status = String(res.statusCode ?? 0);
      metrics.inc('http_requests_total', { route, method, status });
      metrics.observe('http_request_duration_ms', ms, { route, method });
      if (Number(status) >= 500) metrics.inc('http_requests_5xx_total', { route, method });
      if (ms > SLOW_MS) {
        logger.warn(`慢请求 ${ms.toFixed(0)}ms：${method} ${route} → ${status}`);
      }
    };

    return next.handle().pipe(
      tap({
        next: record,
        // 异常也要记：否则"报错多的接口"在指标里完全消失，最需要看的地方是空的
        error: record,
      }),
    );
  }
}
