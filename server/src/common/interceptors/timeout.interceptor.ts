import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Optional,
  Inject,
  RequestTimeoutException,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable, throwError, TimeoutError } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';
import { logger } from '../logger/index.js';
import { metrics } from '../metrics/metrics.js';
import { remainingMs } from '../middleware/request-deadline.js';

// 请求级超时兜底：45s 必须大于 Prisma statement_timeout(30s)，否则把“SQL 慢”误报成“整请求超时”；只停止等待，不取消已执行的查询
export const REQUEST_TIMEOUT_MS = 45_000;
// DI 令牌：超时毫秒数（用 string token 避免 Nest 把 number 当依赖解析）
export const REQUEST_TIMEOUT_TOKEN = 'REQUEST_TIMEOUT_MS';

@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  private readonly timeoutMs: number;

  // 不能写成 constructor(private readonly timeoutMs = 45000)：Nest 当成要注入 Number provider，启动即 UnknownDependencies，须 @Optional + 字符串 token
  constructor(
    @Optional() @Inject(REQUEST_TIMEOUT_TOKEN) timeoutMs?: number,
  ) {
    this.timeoutMs = timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    // 预算口径（2026-11-03）：从请求进入中间件起算，守卫已经花掉的时间要扣掉，
    // 否则「守卫 3×statement_timeout + handler 45s」= 单请求占连接 135s，而浏览器 60s 就放弃了。
    // 没有 deadline（单测直调/内部调用）时退回固定值，行为与改造前一致
    const left = remainingMs(req);
    if (left != null && left <= 0) return throwError(() => this.timedOut(req, 0));
    const effectiveMs = left == null ? this.timeoutMs : Math.min(left, this.timeoutMs);

    return next.handle().pipe(
      timeout(Math.max(1, effectiveMs)),
      catchError((err: unknown) => {
        if (err instanceof TimeoutError) return throwError(() => this.timedOut(req, effectiveMs));
        return throwError(() => err);
      }),
    );
  }

  private timedOut(req: Request, usedMs: number): RequestTimeoutException {
    metrics.inc('request_budget_exhausted_total', { stage: 'handler' });
    const stage = usedMs === 0 ? '进入业务前预算已耗尽' : `>${usedMs}ms`;
    logger.error(
      `请求超时（${stage}，预算 ${this.timeoutMs}ms）：${req.method ?? '?'} ${req.originalUrl ?? '?'}`,
    );
    return new RequestTimeoutException(`请求处理超过 ${formatSeconds(usedMs)} 秒`);
  }
}

// 剩余预算通常不是整秒（如 44030ms）：照旧用「秒」说话，但不把 0.02 秒印成 0 秒
function formatSeconds(ms: number): string {
  if (ms % 1000 === 0) return String(ms / 1000);
  return (ms / 1000).toFixed(2);
}
