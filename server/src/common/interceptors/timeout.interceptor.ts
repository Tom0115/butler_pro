import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  RequestTimeoutException,
} from '@nestjs/common';
import { Observable, throwError, TimeoutError } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';
import { logger } from '../logger/index.js';

/**
 * 请求级超时兜底（2026-10-22 审计）：
 *
 * 为什么需要：Prisma 层已有 `statement_timeout=30s`（单条 SQL 上限），但那只能
 * 覆盖**数据库**。一条请求可能卡在非 DB 的地方——第三方调用（打印服务探测）、
 * 大循环里的同步计算、EventEmitter 未回调、某个 await 永远不 resolve。这类挂起
 * 会让连接（socket）一直被占，客户端早超时重试了，服务端还在积压。
 *
 * 语义：整条请求（handler 执行 + 序列化前）超过 REQUEST_TIMEOUT_MS 即抛
 * RequestTimeoutException → 全局过滤器转成 408 语义的可读响应（HTTP 200 +
 * SYSTEM.REQUEST_TIMEOUT 由过滤器统一）。
 *
 * 取值 45s：必须**大于** Prisma 的 statement_timeout(30s)——否则本拦截器会先于
 * 数据库超时触发，把"这条 SQL 太慢"误报成"整个请求超时"，失去诊断价值。
 * 45s = 30s 语句上限 + 15s 余量（同一请求可能有多条语句）。正常业务请求毫秒级。
 *
 * 注意：RxJS 的 timeout 只停止**等待**，不会取消已在执行的 Promise/数据库查询
 * ——真正的取消靠 statement_timeout + 客户端断开。这里的作用是"尽快把连接还回去
 * 并留下可检索的日志"，不是硬性杀线程。
 */
const REQUEST_TIMEOUT_MS = 45_000;

@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  /**
   * @param timeoutMs 可覆盖（单测用小值，避免真的等 45 秒把测试套件拖慢）
   */
  constructor(private readonly timeoutMs: number = REQUEST_TIMEOUT_MS) {}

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
