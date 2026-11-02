import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Optional,
  Inject,
  RequestTimeoutException,
} from '@nestjs/common';
import { Observable, throwError, TimeoutError } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';
import { logger } from '../logger/index.js';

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
    return next.handle().pipe(
      timeout(this.timeoutMs),
      catchError((err: unknown) => {
        if (err instanceof TimeoutError) {
          const req = ctx.switchToHttp().getRequest<{ method?: string; originalUrl?: string }>();
          logger.error(
            `请求超时（>${this.timeoutMs}ms）：${req.method ?? '?'} ${req.originalUrl ?? '?'}`,
          );
          return throwError(
            () => new RequestTimeoutException(`请求处理超过 ${this.timeoutMs / 1000} 秒`),
          );
        }
        return throwError(() => err);
      }),
    );
  }
}
