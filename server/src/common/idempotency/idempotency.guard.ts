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

// 幂等记录保留时长：只约束 completed 的**回放窗口**（pending 另有租约，见 idempotency.sql.ts 的 PENDING_LEASE_SECONDS）
const RETENTION_MS = 24 * 60 * 60 * 1000;
// 幂等键必须是 UUID：定长（≤64）且两个客户端撞同一键从概率事件变成不可能
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// scope 列宽（schema.prisma IdempotencyKey.scope @db.VarChar(100)）
const SCOPE_MAX = 100;
// 过期清理的节流窗口（放在实例字段上而不是模块级：状态跟着守卫走，单测各建各的实例、互不串扰）
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

// 守卫挂到 req 上的所有权凭据：`/api/product/update` 这类端点要靠 requestHash 做条件回填，否则被回收的旧请求会把新属主的响应覆盖掉
export interface IdempotencySlot {
  scope: string;
  key: string;
  requestHash: string;
}

// scope = 方法 + 路径 + 用户：漏 userId 会让两人撞键后互相回放对方的客户名/金额（跨用户泄露），匿名请求用 anon 兜底
const scopeOf = (req: Request) => {
  const user = (req as Request & { user?: { sub?: string } }).user;
  const who = user?.sub ? `u${user.sub}` : 'anon';
  // 路由先归一化再拼：Express 匹配默认大小写不敏感、且不区分尾斜杠，`/api/Product/Create` 与 `/api/product/create/`
  // 命中的是同一个 handler；原样进 scope 就变成「同一次提交换个写法即可绕开幂等」。
  // 只归一化路径、不动方法：Node 已把已知方法规范成大写，而 scope 里的 `POST ` 前缀是库里已有记录的形态（探针/回放按它断言）
  const path = `${req.baseUrl}${req.path}`.toLowerCase().replace(/\/+$/, '');
  const route = `${req.method} ${path}`;
  // 用户后缀必须留在末尾：scope 列是 varchar(100)，若整体 slice(0,100) 截尾，长路径会把用户后缀切掉——跨用户防护就静默退回「只按路径」，老洞复活；因此截的是路由部分，用户后缀恒保留
  const room = SCOPE_MAX - who.length - 1;
  return `${route.slice(0, Math.max(room, 1))} ${who}`;
};

// 幂等键守卫：做成 Guard 而非 Interceptor——Guard 在业务执行之前运行，能在重复请求真正进入 service 前就拦下并回放首次响应（Interceptor 的 map 在业务之后，届时单已建、库存已扣，拦不住双写）；三态语义 = 无幂等头直接放行（端点声明了 @Idempotent 但客户端没传，退化为旧行为）、首次请求插入 pending 占位后放行（响应由 ResponseInterceptor 记回 response 字段）、重复请求时首次已 completed 则原样回放（HTTP 200 + 相同 body）、仍 pending 则返回 409 语义的业务错误（「请求处理中，请勿重复提交」，避免两个并发请求同时进业务）；并发安全靠 (scope, key) 主键 + INSERT ... ON CONFLICT DO NOTHING 原子占位，不是先查后插（后者并发双双查不到再双双插入）；已知限制：占位后进程崩溃/请求超时会停在 pending，直到租约（PENDING_LEASE_SECONDS，3 分钟）到期被同键重试回收——超时只停止等待、**不取消业务**（probe:idempotency-timeout 实测：45s 掐断后业务仍在 ~50s 提交成功，行停在 pending），所以「还活着的原请求」是常态而非例外：时间维度由租约兜、内容维度由 request_hash 兜、业务唯一键（如 products.dup_key）兜最后一道——租约内重试会被挡，收益是不把提交意图钉死 24h；失败路径必须释放占位：占位只是「处理中」的租约，业务失败（校验错/业务拒绝/MoneyError）必须删掉 pending 行，否则一次失败就把提交意图钉死 24h（实测退货超退确认「首提被拒 → 确认后同键重提」必然失败），由 ResponseInterceptor 的 catchError 调 releaseIdempotencySlot 完成；回放必须可失败降级：response 列被截断/手工改坏时 JSON.parse 抛错会冒成 500「系统繁忙」，解析失败不能 500，也不能放行——这里是「键已用过、内容也一致」的路径，放行等于在有副作用的端点上再执行一次（重复建档/重复开单），所以保留坏行、按「结果无法回放」拒绝，让用户先去列表核对（2026-11-03 从「删行放行」改过来：宁可挡一次也不重复写）；键只回答「是不是同一次提交」，内容另算 request_hash（2026-11-03）：同键不同内容一律拒绝而不是回放（否则改了字段再提会显示旧结果），租约回收也只回收「内容未变」的占位（否则用户改完字段重提就是整笔重跑、多一条近似重复档案）
@Injectable()
export class IdempotencyGuard implements CanActivate {
  // 过期清理的节流状态（见 maybeCleanupExpired）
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
    // 预算入口（2026-11-03）：守卫在任何 DB 往返之前先确认这条请求还有时间——
    // 少了这一步，请求预算就只覆盖 handler，守卫的三次往返会把它整个挤出去（见 request-deadline.ts 注释）。
    // 走 budgeted/withBudget 而不是直接 reject：拒绝的指标与日志只在预算层发生一次，避免两个出口各记一遍
    if (!(await this.budgetEntry(req, res))) return false;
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
    // 内容指纹（2026-11-03）：键只证明「同一次提交意图」，内容得另算——同一个键换了内容再提，回放旧响应就是「改了没生效」，
    // 而租约到期后回收重跑会多建一条近似重复档案
    const fingerprint = requestFingerprint(req.body);

    // 原子占位：INSERT ... ON CONFLICT DO NOTHING RETURNING —— 返回行 = 本次插入成功（自己拿到所有权）；
    // 返回空 = 已有记录（不覆盖），交给下面的回放/回收分支
    const occupied = await this.budgeted(req, res, 'idempotency:occupy', (tx) =>
      tx.$queryRaw<Array<{ key: string }>>(pendingOccupancySql(key, scope, fingerprint)),
    );
    if (!occupied.ok) return false;
    if (occupied.value.length > 0) return this.own(req, scope, key, fingerprint);

    // 已有占位：先看它是不是「死掉的处理中」——租约到期且内容未变即可原子回收，否则同一提交意图会被自己的键挡到 24h（超时路径不释放占位，见类注释）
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

    // 已有记录：读状态、响应与内容指纹
    const lookup = await this.budgeted(req, res, 'idempotency:lookup', (tx) =>
      tx.idempotencyKey.findUnique({
        where: { scope_key: { scope, key } },
        select: { status: true, response: true, requestHash: true },
      }),
    );
    if (!lookup.ok) return false;
    const existing = lookup.value;
    if (!existing) {
      // 行在读的过程中被删掉了（24h 清理、或并发请求刚释放了占位）：**不能无所有权放行**——
      // 这样的请求响应无处回填，之后同键重试会再执行一次，并发两条更能同时进业务（采购/销售没有 dup_key 兜底，就是双单）。
      // 重占一次：抢到就正常执行；仍抢不到说明另一个请求刚拿走，按「处理中」拒绝，让它稍后重试。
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
    // 键相同而内容不同（requestHash 为 null 是加列前的历史行，无从比较，按旧行为放行）
    const contentChanged = existing.requestHash != null && existing.requestHash !== fingerprint;
    if (existing.status === 'completed' && existing.response) {
      if (contentChanged) {
        // 内容变了不能回放（那是另一次提交的结果），但「上一次到底成没成」要尽量说清楚：
        // 只说「可能已成功」会让用户按旧内容在列表里找不到、再提交一次就多建一条 —— completed 行存着完整响应，能给出确定答案。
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
      // 解析失败不能冒到过滤器变 500，但也不能放行：这条分支说明「键用过、内容也一致」，放行即在有副作用的端点上重复执行。
      // 保留坏行（留给人工核对，也让同键继续被挡），按「结果无法回放」拒绝（2026-11-03 从「删行放行」改过来）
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
    // pending：首次仍在处理中；返回 409 语义的业务错误（HTTP 200 + 业务码），文案要明确「这是重复提交」而不是「数据冲突」——后者会让用户以为撞了重名。
    // 内容变过时不能只说「处理中」：那条很可能已经提交成功（超时/进程中断都会留下 pending），得让用户先去看结果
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

  // 入口检查：只要 withBudget 的「还剩多久」与统一出口，**不碰数据库**（所以不开事务——
  // 为了一次纯计算去开事务，等于在请求最前面白付一次 BEGIN/COMMIT）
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

  // 预算包装：把一次 DB 往返压进剩余预算。超时就按「预算耗尽」拒绝——**不释放、不执行**：
  // 若占位 INSERT 其实已经落地，行留在 pending 等租约回收（与 45s 超时同一语义，方向安全）；
  // 若尚未落地，这次请求连键都没占，用户可以立刻重试
  private async budgeted<T>(
    req: Request,
    res: Response,
    stage: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    try {
      // 两次包装各管一段：withBudget 管「应用侧还愿意等多久」（到点就不等了），
      // withStatementBudget 管「PG 许这条语句跑多久」（到点由服务端 cancel，连接立刻还池）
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

  // 预算耗尽的出口：与 45s 超时同一个业务码（前端只需一条超时文案），details.stage 说明卡在哪一段，
  // details.idempotency 让客户端知道「这个键没被占用，可以直接重试」
  private rejectBudget(res: Response, stage: string): void {
    this.reject(
      res,
      ERR.SYSTEM.REQUEST_TIMEOUT,
      '请求处理超时（等待本请求的时间预算），请稍后重试；若反复出现请联系管理员',
      { stage, idempotency: 'budget-exhausted' },
    );
  }

  // 拿到 (scope,key) 的所有权：挂到 req 上供 ResponseInterceptor 回填 completed / 失败释放
  private own(req: Request, scope: string, key: string, requestHash: string): true {
    (req as Request & { idempotency?: IdempotencySlot }).idempotency = {
      scope,
      key,
      requestHash,
    };
    this.maybeCleanupExpired();
    return true;
  }

  // 过期记录清理：原先每个成功占位都顺手删一次，而它是 fire-and-forget——不占请求的时间预算，
  // 却照样要抓一个池连接（DB 慢时能霸占到语句超时），正好是「池被长尾请求占满」的那类等待。
  // 清理本身不时序敏感（completed 只约束 24h 回放窗口），改成最多每 10 分钟一次、且单飞。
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

  // details.idempotency 是给客户端的机器可读标记（'in-flight' 首次仍在处理中 / 'content-changed' 同键换过内容）：
  // 文案是给人看的，前端不该靠字符串匹配决定「要不要跳列表核对」——文案改一次前端就静默失效
  private reject(res: Response, code: string, message: string, details?: unknown): void {
    res
      .status(HttpStatus.OK)
      .json({ code, message, data: null, ...(details === undefined ? {} : { details }) });
  }
}

// 上一次同键提交建出来的商品。只从回放信封的 data 里取三个展示字段：形状不符/解析失败一律 null，
// 宁可退回模糊文案，也不能把不确定的信息当成「已成功」告诉用户。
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

// 释放占位所需的最小依赖面（便于单测注入桩，不绑定 PrismaService 具体类型）
export interface IdempotencySlotStore {
  idempotencyKey: {
    deleteMany(args: {
      where: { scope: string; key: string; status: string };
    }): Promise<{ count: number }>;
  };
}

// 释放幂等占位：删除 (scope, key) 的 pending 行——业务已提交、仅响应回填/序列化失败时 completed 行必须保留（那种情况本就该回放首次结果，不能因一次响应故障让重试再建一张单）；失败只记 warn 并吞掉（释放是尽力而为，绝不能掩盖原始业务异常）；prisma 允许缺省（过滤器/单测场景），缺省即 no-op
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
