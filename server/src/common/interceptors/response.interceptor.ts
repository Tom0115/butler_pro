import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { tap, map, catchError, from, mergeMap, throwError } from 'rxjs';
import type { Request } from 'express';
import { ERR } from '@butler/api-contracts';
import { PrismaService } from '../../modules/prisma/prisma.service.js';
import { logger } from '../logger/index.js';
import { releaseIdempotencySlot } from '../idempotency/idempotency.guard.js';
import { RAW_RESPONSE_KEY } from './raw-response.decorator.js';

// 成功响应包 {code:'OK',message:'',data} 并收口 200；幂等收尾：成功回填 completed，失败/二进制流删 pending（否则一次失败把键钉死 24h）
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const res = ctx.switchToHttp().getResponse();
    if (res.statusCode === HttpStatus.CREATED) {
      res.status(HttpStatus.OK);
    }
    // @RawResponse() 标记的端点（/api/metrics）返回的是协议文本，不能套 JSON 信封
    const isRaw =
      this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ]) === true;
    if (isRaw) return next.handle();

    const req = ctx.switchToHttp().getRequest<Request>();
    const idem = (req as Request & { idempotency?: { scope: string; key: string } }).idempotency;

    return next.handle().pipe(
      map((data) =>
        data instanceof StreamableFile ? data : { code: ERR.OK, message: '', data },
      ),
      tap((payload) => {
        if (!idem) return;
        if (payload instanceof StreamableFile) {
          void releaseIdempotencySlot(this.prisma, idem.scope, idem.key);
          return;
        }
        // 只在首次请求（Guard 占了 pending 位）时回填
        void this.prisma.idempotencyKey
          .update({
            where: { scope_key: { scope: idem.scope, key: idem.key } },
            data: { status: 'completed', response: JSON.stringify(payload) },
          })
          .catch((e) =>
            logger.warn(
              `幂等响应回填失败（scope=${idem.scope}）：${e instanceof Error ? e.message : String(e)}`,
            ),
          );
      }),
      // 失败路径：先释放占位，再把原异常交回全局异常过滤器（响应协议不变）
      catchError((err) => {
        if (!idem) return throwError(() => err);
        return from(releaseIdempotencySlot(this.prisma, idem.scope, idem.key)).pipe(
          mergeMap(() => throwError(() => err)),
        );
      }),
    );
  }
}
