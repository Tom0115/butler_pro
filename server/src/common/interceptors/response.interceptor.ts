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

        catchError((err) => {
          if (!idem) return throwError(() => err);
          return from(releaseIdempotencySlot(this.prisma, idem.scope, idem.key)).pipe(
            mergeMap(() => throwError(() => err)),
          );
        }),
      );




    return idem
      ? new Observable((subscriber) =>
          runWithIdempotency(idem, () => handle().subscribe(subscriber)),
        )
      : handle();
  }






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
