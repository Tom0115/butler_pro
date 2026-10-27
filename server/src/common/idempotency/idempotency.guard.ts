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

// 幂等记录保留时长（远大于任何合理的客户端重试窗口）
const RETENTION_MS = 24 * 60 * 60 * 1000;
// 幂等键必须是 UUID（前端 newSubmitIntent 生成）：既保证 64 字符上限内的定长格式，
// 也让"两个客户端撞同一个键"从概率事件变成不可能（2026-10-27 审计补口，见 canActivate）
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// scope 列宽（schema.prisma IdempotencyKey.scope @db.VarChar(100)）
const SCOPE_MAX = 100;

/**
 * scope = 方法 + 路径 + **用户**（2026-10-27 审计修复）。
 *
 * 原来只有 `方法 + 路径`：两个不同用户/会话若撞上同一个幂等键，会互相"回放"对方的
 * 响应——那是含客户名/金额/单据号的完整业务数据，等于跨用户信息泄露。把 userId 拼进
 * scope 后，同一键在不同用户下各自独立，跨用户串号在结构上不可能发生。
 * 匿名请求（登录端点）用 'anon' 兜底。
 */
const scopeOf = (req: Request) => {
  const user = (req as Request & { user?: { sub?: string } }).user;
  const who = user?.sub ? `u${user.sub}` : 'anon';
  const route = `${req.method} ${req.baseUrl}${req.path}`;
  // 用户后缀必须留在末尾：scope 列是 varchar(100)，若整体 slice(0,100) 截尾，
  // 长路径会把 ` u123` 切掉 —— 跨用户防护就静默退回"只按路径"，老洞复活。
  // 因此截的是路由部分，用户后缀恒保留。
  const room = SCOPE_MAX - who.length - 1;
  return `${route.slice(0, Math.max(room, 1))} ${who}`;
};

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
 *
 * **失败路径必须释放占位（2026-10-22 审计补口）**：占位只是"处理中"的租约，
 * 业务失败（校验错/业务拒绝/MoneyError）必须把 pending 行删掉——否则一次失败就把
 * 这个提交意图钉死 24h（实测：退货超退确认「首提被拒 → 确认后同键重提」必然失败）。
 * 由 ResponseInterceptor 的 catchError 调用 releaseIdempotencySlot 完成。
 *
 * **回放必须可失败降级（2026-10-27 审计修复）**：`JSON.parse(existing.response)` 原来
 * 裸调——response 列若被截断/手工改坏/写入半截，解析抛错会冒到全局过滤器变成 500
 * "系统繁忙"，而这条路径本该是"重复提交被温柔挡住"。现在解析失败即视为无有效回放：
 * 删掉坏行、放行本次请求（用户得到一次正常业务执行，而不是撞 500）。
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
    if (!key) return true;
    if (key.length > 64) {
      this.reject(res, ERR.VALIDATION.FAILED, '幂等键过长（最多 64 字符）');
      return false;
    }
    // 形态校验：非 UUID 一律拒绝（避免任意字符串当键、也避免大小写/空白变体绕过占位）
    if (!UUID_RE.test(key)) {
      this.reject(res, ERR.VALIDATION.FAILED, '幂等键格式不正确，请刷新页面后重试');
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
      // 解析失败不能冒到过滤器变 500（见类注释）：删坏行 + 放行本次请求
      let replay: unknown;
      try {
        replay = JSON.parse(existing.response);
      } catch (e) {
        logger.warn(`幂等回放数据损坏，已删除该记录并按首次请求处理`, {
          scope,
          key: key.slice(0, 8),
          err: e,
        });
        await this.prisma.idempotencyKey
          .deleteMany({ where: { scope, key, status: 'completed' } })
          .catch(() => undefined);
        return true;
      }
      res.status(HttpStatus.OK).json(replay);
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

// 释放占位所需的最小依赖面（便于单测注入桩，不绑定 PrismaService 具体类型）
export interface IdempotencySlotStore {
  idempotencyKey: {
    deleteMany(args: {
      where: { scope: string; key: string; status: string };
    }): Promise<{ count: number }>;
  };
}

/**
 * 释放幂等占位（2026-10-22 审计补口）：删除 `(scope,key)` 的 **pending** 行。
 *
 * - 只删 pending：业务已提交、仅响应回填/序列化失败时 completed 行必须保留
 *   （那种情况本就该回放首次结果，不能因为一次响应故障让重试再建一张单）。
 * - 失败只记 warn 并吞掉：释放占位是尽力而为，绝不能掩盖原始业务异常。
 * - `prisma` 允许缺省（过滤器/单测场景），缺省即 no-op。
 */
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
