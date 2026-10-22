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

/**
 * 成功响应统一包装为 { code: 'OK', message: '', data }（api.md 响应协议）。
 * NestJS 对 POST 默认 201，此处统一收口为 HTTP 200（业务错误 200 的协议基线）。
 * 二进制响应（StreamableFile，api.md 文件流接口）不经 JSON 包装，原样透传。
 *
 * **幂等占位收尾（2026-10-21 审计加固；2026-10-22 补失败路径）**：
 * - 成功：把完整响应体写回 `idempotency_keys.response` 并置 completed——重复请求原样回放。
 * - 失败（校验失败 / BizException / MoneyError / 任何异常）：**删除 pending 占位**，
 *   让同一个提交意图在用户改正后可以重新提交。
 *   只做「成功即 completed」会让一次业务失败把该键钉死在 pending 24h——实测超退确认
 *   （首提 RETURN_QTY_EXCEEDED → 弹窗确认 → 同键重提）必然被自己的幂等键挡住。
 *   删除只匹配 `status = 'pending'`：若业务已提交、仅响应序列化失败，completed 行不会被误删。
 * - 二进制流无法安全回放（存 JSON 会损坏内容）：成功路径同样释放占位，避免永久 pending。
 */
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
        // 二进制流无法安全回放（存 JSON 会损坏内容）：释放占位而不是留下永久 pending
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
