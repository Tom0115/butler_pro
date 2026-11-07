import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
}
  from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { ERR } from '@butler/api-contracts';
import { PrismaService } from '../../modules/prisma/prisma.service.js';
import { logger } from '../logger/index.js';
import { BudgetExhaustedError, withBudget } from '../middleware/request-deadline.js';
import { withStatementBudget } from '../db/statement-budget.js';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { IDEMPOTENCY_HEADER, IDEMPOTENT_KEY } from './idempotency.decorator.js';
import { requestFingerprint } from './idempotency.fingerprint.js';
import { pendingOccupancySql, reclaimStalePendingSql } from './idempotency.sql.js';


const RETENTION_MS = 24 * 60 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SCOPE_MAX = 100;

const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;


export interface IdempotencySlot {
  scope: string;
  key: string;
  requestHash: string;
}


const scopeOf = (req: Request) => {
  const user = (req as Request & { user?: { sub?: string } }).user;
  const who = user?.sub ? `u${user.sub}` : 'anon';



  const path = `${req.baseUrl}${req.path}`.toLowerCase().replace(/\/+$/, '');
  const route = `${req.method} ${path}`;

  const room = SCOPE_MAX - who.length - 1;
  return `${route.slice(0, Math.max(room, 1))} ${who}`;
};


@Injectable()
export class IdempotencyGuard implements CanActivate {

  private lastCleanupAt = 0;
  private cleanupInFlight = false;

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const needIdempotency = this.reflector.getAllAndOverride<boolean>(IDEMPOTENT_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!needIdempotency) return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const res = ctx.switchToHttp().getResponse<Response>();



    if (!(await this.budgetEntry(req, res))) return false;
    const key = (req.headers[IDEMPOTENCY_HEADER] as string | undefined)?.trim();
    if (!key) return true;
    if (key.length > 64) {
      this.reject(res, ERR.VALIDATION.FAILED, '幂等键过长（最多 64 字符）');
      return false;
    }

    if (!UUID_RE.test(key)) {
      this.reject(res, ERR.VALIDATION.FAILED, '幂等键格式不正确，请刷新页面后重试');
      return false;
    }

    const scope = scopeOf(req);


    const fingerprint = requestFingerprint(req.body);



    const occupied = await this.budgeted(req, res, 'idempotency:occupy', (tx) =>
      tx.$queryRaw<Array<{ key: string }>>(pendingOccupancySql(key, scope, fingerprint)),
    );
    if (!occupied.ok) return false;
    if (occupied.value.length > 0) return this.own(req, scope, key, fingerprint);


    const reclaimedSlot = await this.budgeted(req, res, 'idempotency:reclaim', (tx) =>
      tx.$executeRaw(reclaimStalePendingSql(key, scope, fingerprint)),
    );
    if (!reclaimedSlot.ok) return false;
    const reclaimed = reclaimedSlot.value;
    if (reclaimed > 0) {
      logger.warn(
        `幂等占位租约到期，已回收（上次请求多半超时或进程中断）：${scope} key=${key.slice(0, 8)}…`,
      );
      return this.own(req, scope, key, fingerprint);
    }


    const lookup = await this.budgeted(req, res, 'idempotency:lookup', (tx) =>
      tx.idempotencyKey.findUnique({
        where: { scope_key: { scope, key } },
        select: { status: true, response: true, requestHash: true },
      }),
    );
    if (!lookup.ok) return false;
    const existing = lookup.value;
    if (!existing) {



      const reacquired = await this.budgeted(req, res, 'idempotency:reacquire', (tx) =>
        tx.$queryRaw<Array<{ key: string }>>(pendingOccupancySql(key, scope, fingerprint)),
      );
      if (!reacquired.ok) return false;
      if (reacquired.value.length > 0) return this.own(req, scope, key, fingerprint);
      logger.warn(
        `幂等占位在判定途中被清理且重占失败，按「处理中」拒绝：${scope} key=${key.slice(0, 8)}…`,
      );
      this.reject(res, ERR.SYSTEM.DATA_CONFLICT, '该请求正在处理中，请稍后重试', {
        idempotency: 'in-flight',
      });
      return false;
    }

    const contentChanged = existing.requestHash != null && existing.requestHash !== fingerprint;
    if (existing.status === 'completed' && existing.response) {
      if (contentChanged) {


        const previous = previousSubmission(existing.response);
        this.reject(
          res,
          ERR.SYSTEM.DATA_CONFLICT,
          previous
            ? `该幂等键上一次已提交成功（编码 ${previous.code}「${previous.name}」），本次内容与上次不同，未执行`
            : '该幂等键已用于另一次内容不同的提交，请刷新页面后重试',
          { idempotency: 'content-changed', ...(previous == null ? {} : { previous }) },
        );
        return false;
      }
      logger.info(`幂等键重放：${scope} key=${key.slice(0, 8)}…`);


      let replay: unknown;
      try {
        replay = JSON.parse(existing.response);
      } catch (e) {
        logger.warn(`幂等回放数据损坏，按「结果无法回放」拒绝本次请求（不重复执行）`, {
          scope,
          key: key.slice(0, 8),
          err: e,
        });
        this.reject(
          res,
          ERR.SYSTEM.DATA_CONFLICT,
          '上一次提交的结果无法回放，请先到列表核对是否已成功；确认没有再来提交',
          { idempotency: 'unreplayable' },
        );
        return false;
      }
      res.status(HttpStatus.OK).json(replay);
      return false;
    }


    this.reject(
      res,
      ERR.SYSTEM.DATA_CONFLICT,
      contentChanged
        ? '上一次提交可能已成功（本次内容与上次不同），请先在列表核对后再提交'
        : '该请求正在处理中，请勿重复提交；完成后再刷新查看结果',
      { idempotency: contentChanged ? 'content-changed' : 'in-flight' },
    );
    return false;
  }



  private async budgetEntry(req: Request, res: Response): Promise<boolean> {
    try {
      await withBudget(req, 'idempotency:entry', async () => undefined);
      return true;
    } catch (e) {
      if (e instanceof BudgetExhaustedError) {
        this.rejectBudget(res, 'idempotency:entry');
        return false;
      }
      throw e;
    }
  }




  private async budgeted<T>(
    req: Request,
    res: Response,
    stage: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    try {


      return {
        ok: true,
        value: await withBudget(req, stage, () => withStatementBudget(this.prisma, work)),
      };
    } catch (e) {
      if (!(e instanceof BudgetExhaustedError)) throw e;
      this.rejectBudget(res, stage);
      return { ok: false };
    }
  }



  private rejectBudget(res: Response, stage: string): void {
    this.reject(
      res,
      ERR.SYSTEM.REQUEST_TIMEOUT,
      '请求处理超时（等待本请求的时间预算），请稍后重试；若反复出现请联系管理员',
      { stage, idempotency: 'budget-exhausted' },
    );
  }


  private own(req: Request, scope: string, key: string, requestHash: string): true {
    (req as Request & { idempotency?: IdempotencySlot }).idempotency = {
      scope,
      key,
      requestHash,
    };
    this.maybeCleanupExpired();
    return true;
  }




  private maybeCleanupExpired(): void {
    const now = Date.now();
    if (this.cleanupInFlight || now - this.lastCleanupAt < CLEANUP_INTERVAL_MS) return;
    this.lastCleanupAt = now;
    this.cleanupInFlight = true;
    void this.prisma
      .$executeRaw`DELETE FROM idempotency_keys WHERE created_at < ${new Date(now - RETENTION_MS)}`
      .catch(() => undefined)
      .finally(() => {
        this.cleanupInFlight = false;
      });
  }



  private reject(res: Response, code: string, message: string, details?: unknown): void {
    res
      .status(HttpStatus.OK)
      .json({ code, message, data: null, ...(details === undefined ? {} : { details }) });
  }
}



interface PreviousSubmission {
  id: number;
  code: string;
  name: string;
}

function previousSubmission(response: string): PreviousSubmission | null {
  try {
    const body: unknown = JSON.parse(response);
    const data = (body as { data?: unknown } | null)?.data;
    if (data == null || typeof data !== 'object') return null;
    const row = data as { id?: unknown; code?: unknown; name?: unknown };
    if (typeof row.id !== 'number' || typeof row.code !== 'string' || typeof row.name !== 'string') {
      return null;
    }
    return { id: row.id, code: row.code, name: row.name };
  } catch {
    return null;
  }
}


export interface IdempotencySlotStore {
  idempotencyKey: {
    deleteMany(args: {
      where: { scope: string; key: string; status: string };
    }): Promise<{ count: number }>;
  };
}


export async function releaseIdempotencySlot(
  prisma: IdempotencySlotStore | null | undefined,
  scope: string,
  key: string,
): Promise<void> {
  if (!prisma) return;
  try {
    await prisma.idempotencyKey.deleteMany({ where: { scope, key, status: 'pending' } });
  } catch (e) {
    logger.warn(
      `幂等占位释放失败（scope=${scope}）：${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
