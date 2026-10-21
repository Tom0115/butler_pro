import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { tap, map } from 'rxjs';
import type { Request } from 'express';
import { ERR } from '@butler/api-contracts';
import { PrismaService } from '../../modules/prisma/prisma.service.js';
import { logger } from '../logger/index.js';

/**
 * 成功响应统一包装为 { code: 'OK', message: '', data }（api.md 响应协议）。
 * NestJS 对 POST 默认 201，此处统一收口为 HTTP 200（业务错误 200 的协议基线）。
 * 二进制响应（StreamableFile，api.md 文件流接口）不经 JSON 包装，原样透传。
 *
 * **幂等响应回填（2026-10-21 审计加固）**：带幂等键的首次请求，在响应发出前把
 * 完整响应体写回 `idempotency_keys.response` 并置 completed——后续重复请求由
 * IdempotencyGuard 原样回放。写回失败只记 warn（不影响本次响应，代价是那次
 * 重试会继续被 pending 挡住而非回放）。
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const res = ctx.switchToHttp().getResponse();
    if (res.statusCode === HttpStatus.CREATED) {
      res.status(HttpStatus.OK);
    }
    const req = ctx.switchToHttp().getRequest<Request>();
    const idem = (req as Request & { idempotency?: { scope: string; key: string } }).idempotency;

    return next.handle().pipe(
      map((data) =>
        data instanceof StreamableFile ? data : { code: ERR.OK, message: '', data },
      ),
      tap((payload) => {
        // 只在首次请求（Guard 占了 pending 位）且是 JSON 响应时回填
        if (!idem || payload instanceof StreamableFile) return;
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
    );
  }
}
