import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IdempotencyGuard } from './idempotency.guard.js';
import { requestFingerprint } from './idempotency.fingerprint.js';

/**
 * 幂等守卫的行为单测（2026-10-27 审计补口）。
 *
 * 原有 `idempotency.release.test.ts` 只覆盖"失败后释放占位"；守卫本身的判定逻辑
 * （键形态、scope 含用户、回放降级）此前**零测试**，而它们是 2026-10-27 审计里
 * 三条 P1 的落点。这里用假 Prisma 锁死：
 * 1. 无头/无 @Idempotent → 直接放行（向后兼容）
 * 2. 非 UUID 键 → 拒绝且不落库（原来任意字符串都能当键）
 * 3. scope 含 userId → 不同用户同键互不干扰（原来会跨用户回放响应）
 * 4. completed 回放原样 body，且 status 200
 * 5. **回放数据损坏 → 按「结果无法回放」拒绝（unreplayable），绝不重复执行、也绝不放行**
 * 6. pending → 返回"处理中"业务错（HTTP 200 + DATA_CONFLICT）
 */
interface RawCall {
  sql: string;
  params: unknown[];
}

// Prisma.sql 产物是 { sql, values } 对象（守卫已不再用模板标签直写 SQL），这里统一取值
function asSql(arg: unknown): { text: string; values: unknown[] } {
  const maybe = arg as { sql?: unknown; strings?: readonly string[]; values?: unknown[] };
  if (typeof maybe?.sql === 'string') return { text: maybe.sql, values: maybe.values ?? [] };
  if (Array.isArray(maybe?.strings)) {
    return { text: maybe.strings.join('?'), values: maybe.values ?? [] };
  }
  return { text: String(arg), values: [] };
}

function fakePrisma(opts: {
  existing?: { status: string; response: string | null; requestHash?: string | null } | null;
  inserted?: boolean;
  reclaimed?: number;
} = {}) {
  const rawCalls: RawCall[] = [];
  const execCalls: RawCall[] = [];
  const findUniqueCalls: unknown[] = [];
  const deleteManyCalls: unknown[] = [];
  const prisma = {
    $queryRaw: (arg: unknown) => {
      const { text, values } = asSql(arg);
      rawCalls.push({ sql: text, params: values });
      // 模拟 INSERT ... ON CONFLICT DO NOTHING RETURNING key
      return Promise.resolve(opts.inserted === false ? [] : [{ key: values[0] }]);
    },
    $executeRaw: (arg: unknown) => {
      const { text, values } = asSql(arg);
      execCalls.push({ sql: text, params: values });
      // 回收语句返回 count（>0 表示本请求抢到了这个键），惰性清理恒 0
      return Promise.resolve(text.includes('UPDATE idempotency_keys') ? (opts.reclaimed ?? 0) : 0);
    },
    idempotencyKey: {
      findUnique: (args: unknown) => {
        findUniqueCalls.push(args);
        return Promise.resolve(opts.existing ?? null);
      },
      deleteMany: (args: unknown) => {
        deleteManyCalls.push(args);
        return Promise.resolve({ count: 1 });
      },
    },
  };
  return { prisma, rawCalls, execCalls, findUniqueCalls, deleteManyCalls };
}

function makeCtx(req: Record<string, unknown>) {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  const ctx = {
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
  return { ctx, res, req };
}

function guardFor(opts: Parameters<typeof fakePrisma>[0], idempotent = true) {
  const fake = fakePrisma(opts);
  const reflector = {
    getAllAndOverride: () => idempotent,
  } as unknown as Reflector;
  const guard = new IdempotencyGuard(reflector, fake.prisma as never);
  return { guard, ...fake };
}

const VALID_KEY = '1f8e2c9a-4b3d-4e5f-8a9b-0c1d2e3f4a5b';

describe('IdempotencyGuard 判定逻辑', () => {
  it('端点未声明 @Idempotent 时直接放行', async () => {
    const { guard } = guardFor({}, false);
    const { ctx } = makeCtx({ method: 'POST', baseUrl: '/api', path: '/x', headers: {} });
    assert.equal(await guard.canActivate(ctx), true);
  });

  it('没有幂等头时放行（保持向后兼容）', async () => {
    const { guard, rawCalls } = guardFor({});
    const { ctx } = makeCtx({ method: 'POST', baseUrl: '/api', path: '/x', headers: {} });
    assert.equal(await guard.canActivate(ctx), true);
    assert.equal(rawCalls.length, 0, '没键就不该碰数据库');
  });

  it('非 UUID 键被拒绝且不落库（原来任意字符串都能当键）', async () => {
    const { guard, rawCalls } = guardFor({});
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/sale/create',
      headers: { 'x-idempotency-key': 'not-a-uuid' },
    });
    assert.equal(await guard.canActivate(ctx), false);
    assert.equal(rawCalls.length, 0);
    const body = res.body as { code: string; message: string };
    assert.match(body.message, /幂等键/);
  });

  it('scope 含 userId：不同用户同一键互不干扰（原来会跨用户回放响应）', async () => {
    const { guard, rawCalls } = guardFor({ inserted: true });
    const { ctx } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/sale/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      user: { sub: '42' },
    });
    assert.equal(await guard.canActivate(ctx), true);
    assert.equal(rawCalls.length, 1);
    const scope = rawCalls[0]!.params[1] as string;
    assert.match(scope, /u42$/, `scope 必须以 u42 结尾，实际 ${scope}`);
  });

  it('超长路径下 scope 仍保留用户后缀（截断不能把跨用户防护切掉）', async () => {
    const { guard, rawCalls } = guardFor({ inserted: true });
    // trigger 判定为：先拼路由（约 120 字符）再拼 ` u42`，若整体 slice(0,100) 会把后缀切掉
    const { ctx } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: `/${'a'.repeat(120)}`,
      headers: { 'x-idempotency-key': VALID_KEY },
      user: { sub: '42' },
    });
    assert.equal(await guard.canActivate(ctx), true);
    const scope = rawCalls[0]!.params[1] as string;
    assert.ok(scope.length <= 100, `scope 必须 ≤100 字符（列宽），实际 ${scope.length}`);
    assert.match(scope, /u42$/, `超长路径下 scope 仍须以 u42 结尾，实际 ${scope}`);
  });

  it('匿名请求 scope 用 anon 兜底', async () => {
    const { guard, rawCalls } = guardFor({ inserted: true });
    const { ctx } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/auth/login',
      headers: { 'x-idempotency-key': VALID_KEY },
    });
    await guard.canActivate(ctx);
    assert.match(rawCalls[0]!.params[1] as string, /anon$/);
  });

  it('completed 回放：原样返回首次 body，HTTP 200，不再进业务', async () => {
    const payload = { code: 'OK', message: '', data: { id: '123' } };
    const { guard } = guardFor({
      inserted: false,
      existing: { status: 'completed', response: JSON.stringify(payload) },
    });
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/sale/create',
      headers: { 'x-idempotency-key': VALID_KEY },
    });
    assert.equal(await guard.canActivate(ctx), false);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, payload);
  });

  it('回放数据损坏 → 拒绝而不放行（放行 = 有副作用的端点重复执行），坏行保留', async () => {
    // 2026-11-03 审查：原来这里是「删坏行 + 放行本次请求」——键用过、内容也一致，放行就是在销售/退货端点上再执行一次。
    // 现在保留坏行（同键继续被挡、留痕给人工核对），只回「结果无法回放，请先核对」。
    const { guard, deleteManyCalls } = guardFor({
      inserted: false,
      existing: { status: 'completed', response: '{"code":"OK",' }, // 半截 JSON
    });
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/sale/create',
      headers: { 'x-idempotency-key': VALID_KEY },
    });
    assert.equal(await guard.canActivate(ctx), false, '损坏记录不得放行本次请求');
    assert.equal(res.statusCode, 200);
    const body = res.body as { code: string; details: { idempotency: string } };
    assert.equal(body.code, 'SYSTEM_DATA_CONFLICT');
    assert.equal(body.details.idempotency, 'unreplayable');
    assert.equal(deleteManyCalls.length, 0, '坏行要留着（删了同键会被当新提交）');
  });

  it('pending → 返回"处理中"业务错（HTTP 200 + DATA_CONFLICT）', async () => {
    const { guard } = guardFor({ inserted: false, existing: { status: 'pending', response: null } });
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/sale/create',
      headers: { 'x-idempotency-key': VALID_KEY },
    });
    assert.equal(await guard.canActivate(ctx), false);
    assert.equal(res.statusCode, 200);
    const body = res.body as { code: string; message: string };
    assert.match(body.code, /DATA_CONFLICT|CONFLICT/);
    assert.match(body.message, /正在处理|请勿重复/);
  });

  it('pending 超过租约 → 原子回收后放行（超时/崩溃不再把键钉死 24h）', async () => {
    const { guard, execCalls, findUniqueCalls } = guardFor({ inserted: false, reclaimed: 1 });
    const { ctx, req } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/sale/create',
      headers: { 'x-idempotency-key': VALID_KEY },
    });
    assert.equal(await guard.canActivate(ctx), true, '租约到期的占位必须让本次请求通过');
    // 抢到所有权 = req 上挂了幂等槽，否则成功响应不会回填、失败也不会释放
    assert.deepEqual(
      (req as { idempotency?: unknown }).idempotency,
      { scope: 'POST /api/sale/create anon', key: VALID_KEY },
    );
    const reclaim = execCalls.find((c) => c.sql.includes('UPDATE idempotency_keys'));
    assert.ok(reclaim, '必须发出回收语句');
    // 回收的三个前提条件缺一不可：只碰 pending、只碰过期的、并且真的续租（created_at 重置）
    assert.match(reclaim.sql, /status = 'pending'/);
    assert.match(reclaim.sql, /created_at < now\(\) - make_interval/);
    assert.ok(
      reclaim.params.includes(180),
      `租约参数应为 180s（REQUEST_TIMEOUT_MS 的 4 倍），实际 ${JSON.stringify(reclaim.params)}`,
    );
    assert.equal(findUniqueCalls.length, 0, '回收成功不必再读旧状态');
  });

  it('pending 未到租约 → 仍然拒绝（不能回收还活着的请求）', async () => {
    const { guard } = guardFor({
      inserted: false,
      reclaimed: 0,
      existing: { status: 'pending', response: null },
    });
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/sale/create',
      headers: { 'x-idempotency-key': VALID_KEY },
    });
    assert.equal(await guard.canActivate(ctx), false);
    const body = res.body as { message: string };
    assert.match(body.message, /正在处理|请勿重复/);
  });

  // ---- 内容指纹（2026-11-03 审查）：键只证明「同一次提交意图」，内容得另算 ----
  // 背景：completed 行只按 (scope,key) 回放，改了字段再提会显示上一次的结果（「改了没生效」）；
  // 租约回收也只按 (scope,key) 放行，内容变过的重提会整笔重跑、多出一条近似重复档案

  it('占位写入请求体指纹（sha256），供回收/回放判定内容是否变过', async () => {
    const { guard, rawCalls } = guardFor({ inserted: true });
    const { ctx } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/product/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      body: { name: '可乐', salePrice: '3.00' },
    });
    assert.equal(await guard.canActivate(ctx), true);
    const hash = rawCalls[0]!.params[2] as string;
    assert.match(hash, /^[0-9a-f]{64}$/, `占位必须写入 sha256 指纹，实际 ${hash}`);
  });

  it('completed 但内容变了 → 拒绝而不是回放旧响应（「改了没生效」的根因）', async () => {
    const payload = { code: 'OK', message: '', data: { id: '123' } };
    const { guard } = guardFor({
      inserted: false,
      existing: {
        status: 'completed',
        response: JSON.stringify(payload),
        requestHash: requestFingerprint({ name: '雪碧', salePrice: '3.00' }),
      },
    });
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/product/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      body: { name: '可乐', salePrice: '3.00' },
    });
    assert.equal(await guard.canActivate(ctx), false);
    assert.notDeepEqual(res.body, payload, '改过的内容绝不能拿到上一次的响应');
    const out = res.body as {
      code: string;
      message: string;
      details?: { idempotency?: string };
    };
    assert.equal(out.details?.idempotency, 'content-changed', '前端靠 details 而不是文案分支');
    assert.match(out.message, /内容不同|刷新/);
  });

  it('completed 但内容变了：回放信封里有商品时，details.previous 给出 id/编码/名称', async () => {
    const payload = {
      code: 'OK',
      message: '',
      data: { id: 42, code: 'P1042', name: '可乐 330ml', salePrice: '3.00' },
    };
    const { guard } = guardFor({
      inserted: false,
      existing: {
        status: 'completed',
        response: JSON.stringify(payload),
        requestHash: requestFingerprint({ name: '雪碧', salePrice: '3.00' }),
      },
    });
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/product/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      body: { name: '可乐', salePrice: '3.00' },
    });
    assert.equal(await guard.canActivate(ctx), false);
    const out = res.body as {
      message: string;
      details?: { idempotency?: string; previous?: { id: number; code: string; name: string } };
    };
    assert.equal(out.details?.idempotency, 'content-changed');
    assert.deepEqual(out.details?.previous, { id: 42, code: 'P1042', name: '可乐 330ml' });
    assert.match(out.message, /P1042/, '文案要带上上一次的编码，用户才找得到那条记录');
  });

  it('completed 且内容一致 → 照常回放（键序不同也算同一份内容）', async () => {
    const payload = { code: 'OK', message: '', data: { id: '123' } };
    const { guard } = guardFor({
      inserted: false,
      existing: {
        status: 'completed',
        response: JSON.stringify(payload),
        requestHash: requestFingerprint({ salePrice: '3.00', name: '可乐' }),
      },
    });
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/product/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      body: { name: '可乐', salePrice: '3.00' },
    });
    assert.equal(await guard.canActivate(ctx), false);
    assert.deepEqual(res.body, payload);
  });

  it('pending 且内容已变 → 提示先核对结果（不能只说「处理中」）', async () => {
    const { guard } = guardFor({
      inserted: false,
      reclaimed: 0,
      existing: {
        status: 'pending',
        response: null,
        requestHash: requestFingerprint({ name: '旧名字' }),
      },
    });
    const { ctx, res } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/product/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      body: { name: '新名字' },
    });
    assert.equal(await guard.canActivate(ctx), false);
    const out = res.body as { message: string; details?: { idempotency?: string } };
    assert.equal(out.details?.idempotency, 'content-changed');
    assert.match(out.message, /核对/);
  });
});
