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


export const REQUEST_TIMEOUT_MS = 45_000;

export const REQUEST_TIMEOUT_TOKEN = 'REQUEST_TIMEOUT_MS';

@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  private readonly timeoutMs: number;


  constructor(
    @Optional() @Inject(REQUEST_TIMEOUT_TOKEN) timeoutMs?: number,
  ) {
    this.timeoutMs = timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();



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


function formatSeconds(ms: number): string {
  if (ms % 1000 === 0) return String(ms / 1000);
  return (ms / 1000).toFixed(2);
}
