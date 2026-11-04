import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, map, catchError, from, mergeMap, throwError, concatMap } from 'rxjs';
import type { Request } from 'express';
import { ERR } from '@butler/api-contracts';
import { PrismaService } from '../../modules/prisma/prisma.service.js';
import { logger } from '../logger/index.js';
import { metrics } from '../metrics/metrics.js';
import { releaseIdempotencySlot, type IdempotencySlot } from '../idempotency/idempotency.guard.js';
import { currentIdempotency, runWithIdempotency } from '../idempotency/idempotency.complete.js';
import { RAW_RESPONSE_KEY } from './raw-response.decorator.js';

// 成功响应包 {code:'OK',message:'',data} 并收口 200；幂等收尾：成功回填 completed（已改造的域在业务事务内回填，这里只兜未改造的域），失败/二进制流删 pending（否则一次失败把键钉死 24h）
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
    const idem = (req as Request & { idempotency?: IdempotencySlot }).idempotency;

    const handle = () =>
      next.handle().pipe(
        map((data) =>
          data instanceof StreamableFile ? data : { code: ERR.OK, message: '', data },
        ),
        // 幂等收尾：改造过的域已在业务事务内回填（九段第 9 段），这里不写第二次；未改造的域继续走 legacy 回填，
        // 并用计数器量出「还在事务外回填」的流量（归零才算全仓改造完成）。legacy 路径的代价见 markCompleted 注释
        concatMap(async (payload) => {
          if (!idem) return payload;
          if (payload instanceof StreamableFile) {
            await releaseIdempotencySlot(this.prisma, idem.scope, idem.key);
            return payload;
          }
          if (currentIdempotency()?.completed) return payload;
          metrics.inc('idempotency_backfill_outside_tx_total');
          await this.markCompleted(idem, payload);
          return payload;
        }),
        // 失败路径：先释放占位，再把原异常交回全局异常过滤器（响应协议不变）
        catchError((err) => {
          if (!idem) return throwError(() => err);
          return from(releaseIdempotencySlot(this.prisma, idem.scope, idem.key)).pipe(
            mergeMap(() => throwError(() => err)),
          );
        }),
      );

    // 必须在上下文里**订阅**，而不是只在上下文里建流：rxjs 的 defer 是「先调工厂拿 Observable、工厂返回后再 subscribe」，
    // 工厂返回的那一刻 ALS.run 已经退出——只在 run 里 handle() 的话，真正跑数据流时上下文早没了，
    // 事务内的 completeIdempotency 会静默退化成 no-op（本次改造就白做）。所以手动订阅并交出 Subscription 作 teardown。
    return idem
      ? new Observable((subscriber) =>
          runWithIdempotency(idem, () => handle().subscribe(subscriber)),
        )
      : handle();
  }

  // legacy 回填：只在「业务没在事务内回填」时走这里（未改造的域）。写失败只记 warn——不能因为「记不上回放数据」把已成功的业务报成失败。
  // 代价是这种情形下行仍停在 pending，租约到期后同内容重试会整笔重跑（事务内回填的域没有这个窗口：回填与业务同 commit）
  // 所以失败必须留痕（2026-11-03，坑 154 的教训：被吞的异常要计数，否则「没实现/没写进去」看起来和「没问题」一样）
  // 回填是**条件写**：只写自己那份 pending 占位（指纹一致）。行若已被租约回收（另一个请求接管）或被删，
  // count=0——写下去就是把新属主的响应覆盖成自己的，直接破坏「一个键一个响应」的不变式
  private async markCompleted(idem: IdempotencySlot, payload: unknown): Promise<void> {
    try {
      const { count } = await this.prisma.idempotencyKey.updateMany({
        where: {
          scope: idem.scope,
          key: idem.key,
          status: 'pending',
          requestHash: idem.requestHash,
        },
        data: { status: 'completed', response: JSON.stringify(payload) },
      });
      if (count === 0) {
        metrics.inc('idempotency_complete_write_failures_total');
        logger.warn(
          `幂等回填被条件拒绝（占位已被回收或删除，不覆盖他人响应）：scope=${idem.scope}`,
        );
      }
    } catch (e) {
      metrics.inc('idempotency_complete_write_failures_total');
      logger.warn(
        `幂等响应回填失败（scope=${idem.scope}）：${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
