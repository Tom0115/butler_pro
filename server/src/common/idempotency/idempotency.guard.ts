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
import { IDEMPOTENCY_HEADER, IDEMPOTENT_KEY } from './idempotency.decorator.js';

/** 幂等记录保留时长（远大于任何合理的客户端重试窗口） */
const RETENTION_MS = 24 * 60 * 60 * 1000;
/** scope 取 方法+路径，避免不同端点的相同 key 互相干扰 */
const scopeOf = (req: Request) => `${req.method} ${req.baseUrl}${req.path}`.slice(0, 100);

/**
 * 幂等键守卫（2026-10-21 审计加固）。
 *
 * 为什么做成 Guard 而不是 Interceptor：Guard 在**业务执行之前**运行，能在重复请求
 * 真正进入 service 前就拦下并回放首次响应；Interceptor 的 map 在业务之后，届时
 * 业务已执行完（单已建、库存已扣），拦不住双写。
 *
 * 三态语义：
 * - 无幂等头 → 直接放行（端点声明了 @Idempotent 但客户端没传，退化为旧行为，
 *   保持向后兼容；是否强制由端点自行决定）
 * - 首次请求 → 插入 pending 记录占位 → 放行；响应由 ResponseInterceptor 记回 response 字段
 * - 重复请求：
 *   - 首次已 completed → **原样回放首次响应**（HTTP 200 + 相同 body），客户端不会重复建单
 *   - 首次仍 pending → 返回 409 语义的业务错误（"请求处理中，请勿重复提交"），
 *     避免两个并发请求同时进入业务
 *
 * 并发安全：用 (scope, key) 主键 + `INSERT ... ON CONFLICT DO NOTHING` 原子占位，
 * **不是先查后插**（后者两个并发请求会双双查不到再双双插入）。
 * 已知限制：占位后若进程在处理中崩溃，记录会停在 pending 直到过期——此时后续重试
 * 会拿到"处理中"提示，需等过期（24h）或人工清理。取舍：宁可让用户重试被挡，
 * 也不能冒双写的风险（双写造成的账实不符无法自动修复）。
 */
@Injectable()
export class IdempotencyGuard implements CanActivate {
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
    const key = (req.headers[IDEMPOTENCY_HEADER] as string | undefined)?.trim();
    // 没传幂等键：退化为旧行为（向后兼容），端点可自行决定是否在契约层强制要求
    if (!key) return true;
    if (key.length > 64) {
      this.reject(res, ERR.VALIDATION.FAILED, '幂等键过长（最多 64 字符）');
      return false;
    }

    const scope = scopeOf(req);

    // 原子占位：命中冲突说明已有记录（不再插入，也不覆盖）
    const inserted = await this.prisma.$queryRaw<Array<{ key: string }>>`
      INSERT INTO idempotency_keys (key, scope, status)
      VALUES (${key}, ${scope}, 'pending')
      ON CONFLICT (scope, key) DO NOTHING
      RETURNING key
    `;
    if (inserted.length > 0) {
      // 首次请求：放行，并把 (scope,key) 挂到 req 上供 ResponseInterceptor 回填
      (req as Request & { idempotency?: { scope: string; key: string } }).idempotency = {
        scope,
        key,
      };
      // 顺带清理过期记录（低成本，且保证表不会无限增长）
      void this.prisma
        .$executeRaw`DELETE FROM idempotency_keys WHERE created_at < ${new Date(Date.now() - RETENTION_MS)}`
        .catch(() => undefined);
      return true;
    }

    // 已有记录：读状态与响应
    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { scope_key: { scope, key } },
      select: { status: true, response: true },
    });
    if (!existing) {
      // 极端竞态：刚被清理掉，按首次处理（放行）
      return true;
    }
    if (existing.status === 'completed' && existing.response) {
      logger.info(`幂等键重放：${scope} key=${key.slice(0, 8)}…`);
      res.status(HttpStatus.OK).json(JSON.parse(existing.response));
      return false;
    }
    // pending：首次仍在处理中。返回 409 语义的业务错误（HTTP 200 + 业务码），
    // 文案要明确"这是重复提交"而不是"数据冲突"——后者会让用户以为撞了重名。
    this.reject(
      res,
      ERR.SYSTEM.DATA_CONFLICT,
      '该请求正在处理中，请勿重复提交；完成后再刷新查看结果',
    );
    return false;
  }

  private reject(res: Response, code: string, message: string): void {
    res.status(HttpStatus.OK).json({ code, message, data: null });
  }
}
