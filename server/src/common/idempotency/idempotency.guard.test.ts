import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IdempotencyGuard } from './idempotency.guard.js';
import { ERR } from '@butler/api-contracts';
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
  // 「读到空行」分支里的重占是否成功（2026-11-03）：第一次 INSERT 由 inserted 决定，第二次由它决定，
  // 两条路必须能分别断言——都走 inserted 就测不出「重占失败也要拒绝」
  reacquired?: boolean;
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
      const isInsert = text.includes('INSERT INTO idempotency_keys');
      const attempt = isInsert
        ? rawCalls.filter((c) => c.sql.includes('INSERT INTO idempotency_keys')).length
        : 0;
      const won = attempt <= 1 ? opts.inserted !== false : (opts.reacquired ?? false);
      return Promise.resolve(won ? [{ key: values[0] }] : []);
    },
    $executeRaw: (arg: unknown) => {
      const { text, values } = asSql(arg);
      execCalls.push({ sql: text, params: values });
      // 回收语句返回 count（>0 表示本请求抢到了这个键），惰性清理恒 0
      return Promise.resolve(text.includes('UPDATE idempotency_keys') ? (opts.reclaimed ?? 0) : 0);
    },
    // 守卫的 DB 往返现在跑在「带预算的事务」里（withStatementBudget）：假事务只把 set_config 那次
    // $executeRaw 吃掉（它不参与断言），其余调用原样落到本对象上
    $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        // set_config(...)（标签模板调用 → 参数是字符串数组）只是下推预算，不参与断言；
        // 业务 SQL（回收 UPDATE 等，传的是 { text, values }）原样落到本对象，别被假事务悄悄吃掉
        $executeRaw: (arg: unknown) =>
          Array.isArray(arg) ? Promise.resolve(1) : prisma.$executeRaw(arg),
        $queryRaw: (arg: unknown) => prisma.$queryRaw(arg),
        idempotencyKey: prisma.idempotencyKey,
      } as never),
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
      { scope: 'POST /api/sale/create anon', key: VALID_KEY, requestHash: requestFingerprint(undefined) },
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

  // ---- 读到空行（2026-11-03 审查）----
  // 原实现在「占位存在 → 再读却没了」（24h 清理、或并发请求刚释放占位）时直接 return true：
  // 不占位、也不挂所有权凭据。后果是这次请求的响应无处回填，同键重试会再执行一次；
  // 并发两条更能同时进业务——商品有 dup_key 兜底看不出来，采购/销售/资金没有，就是双单

  it('占位在判定途中被清理 → 重占成功后放行，并照常挂上所有权凭据', async () => {
    const body = { supplierId: 1, items: [] };
    const { guard, rawCalls } = guardFor({ inserted: false, reacquired: true });
    const { ctx, req } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/purchase/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      user: { sub: '7' },
      body,
    });
    assert.equal(await guard.canActivate(ctx), true, '重新抢到占位就该正常执行');
    assert.equal(
      rawCalls.filter((c) => c.sql.includes('INSERT INTO idempotency_keys')).length,
      2,
      '第一次占位没抢到，判定途中被删后必须再重占一次',
    );
    assert.deepEqual((req as { idempotency?: unknown }).idempotency, {
      scope: 'POST /api/purchase/create u7',
      key: VALID_KEY,
      requestHash: requestFingerprint(body),
    });
  });

  it('占位在判定途中被清理且重占失败 → 按「处理中」拒绝，绝不无所有权放行', async () => {
    const { guard } = guardFor({ inserted: false, reacquired: false });
    const { ctx, res, req } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/purchase/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      user: { sub: '7' },
      body: { supplierId: 1 },
    });
    assert.equal(await guard.canActivate(ctx), false, '没有所有权就不许进业务');
    const out = res.body as { code: string; details?: { idempotency?: string } };
    assert.equal(out.code, 'SYSTEM_DATA_CONFLICT');
    assert.equal(out.details?.idempotency, 'in-flight');
    assert.equal(
      (req as { idempotency?: unknown }).idempotency,
      undefined,
      '没拿到所有权就不许挂凭据（否则回填会覆盖别人的行）',
    );
  });

  it('scope 归一化：大小写与尾斜杠不同的同一路由算同一次提交', async () => {
    const plain = guardFor({ inserted: true });
    await plain.guard.canActivate(
      makeCtx({
        method: 'POST',
        baseUrl: '/api',
        path: '/product/create',
        headers: { 'x-idempotency-key': VALID_KEY },
      }).ctx,
    );
    const variant = guardFor({ inserted: true });
    await variant.guard.canActivate(
      makeCtx({
        method: 'POST',
        baseUrl: '/api',
        path: '/Product/Create/',
        headers: { 'x-idempotency-key': VALID_KEY },
      }).ctx,
    );
    const a = plain.rawCalls[0]!.params[1] as string;
    const b = variant.rawCalls[0]!.params[1] as string;
    assert.equal(a, 'POST /api/product/create anon');
    assert.equal(b, a, 'Express 把它们路由到同一个 handler，scope 也必须相同，否则换个写法就绕开幂等');
  });

  /**
   * 请求预算（2026-11-03）：45s 原本只覆盖 handler，守卫的三次 DB 往返在时钟之外——
   * 最坏「守卫 3×statement_timeout + handler 45s」= 单请求占连接 135s，而浏览器 60s 就放弃了。
   */
  it('入口即超预算 → 按超时拒绝，一次 DB 往返都不发', async () => {
    const { guard, rawCalls, execCalls, findUniqueCalls } = guardFor({ inserted: true });
    const { ctx, res, req } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/product/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      deadlineAt: Date.now() - 1,
      body: { name: '建档' },
    });
    assert.equal(await guard.canActivate(ctx), false, '预算没了就不许进业务');
    const out = res.body as { code: string; details?: { idempotency?: string; stage?: string } };
    assert.equal(out.code, ERR.SYSTEM.REQUEST_TIMEOUT, '与 45s 超时同一业务码，前端只需一条超时文案');
    assert.equal(out.details?.idempotency, 'budget-exhausted');
    assert.equal(out.details?.stage, 'idempotency:entry');
    assert.deepEqual(
      [rawCalls.length, execCalls.length, findUniqueCalls.length],
      [0, 0, 0],
      '预算耗尽还发 SQL = 又一条「结果没人收」的写',
    );
    assert.equal((req as { idempotency?: unknown }).idempotency, undefined, '没占位就不能挂所有权');
  });

  it('占位 INSERT 吃掉预算 → 拒绝且不释放、不挂所有权（行留给租约回收）', async () => {
    const calls: string[] = [];
    const prisma = {
      $queryRaw: () => {
        calls.push('insert');
        return new Promise((resolve) => setTimeout(() => resolve([{ key: VALID_KEY }]), 600));
      },
      $executeRaw: () => {
        calls.push('cleanup');
        return Promise.resolve(0);
      },
      $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $executeRaw: () => Promise.resolve(1),
          $queryRaw: () => prisma.$queryRaw(),
        } as never),
      idempotencyKey: {
        findUnique: () => {
          calls.push('lookup');
          return Promise.resolve(null);
        },
        deleteMany: () => {
          calls.push('release');
          return Promise.resolve({ count: 1 });
        },
      },
    };
    const reflector = { getAllAndOverride: () => true } as unknown as Reflector;
    const guard = new IdempotencyGuard(reflector, prisma as never);
    const { ctx, res, req } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/product/create',
      headers: { 'x-idempotency-key': VALID_KEY },
      deadlineAt: Date.now() + 150,
      body: { name: '建档' },
    });
    assert.equal(await guard.canActivate(ctx), false);
    const out = res.body as { code: string; details?: { idempotency?: string; stage?: string } };
    assert.equal(out.code, ERR.SYSTEM.REQUEST_TIMEOUT);
    assert.equal(out.details?.stage, 'idempotency:occupy');
    assert.equal((req as { idempotency?: unknown }).idempotency, undefined);
    assert.deepEqual(
      calls,
      ['insert'],
      '超时只能停等：不释放（可能已落地，删了就是双写窗口）、也不许继续往下走',
    );
  });

  // 过期清理曾挂在每次占位成功之后（fire-and-forget）：它不占请求预算，却照样抓一个池连接，
  // 数据库变慢时能霸占到语句超时——正是「池被长尾请求占满」的那类等待。现在节流到 10 分钟一次。
  it('过期清理被节流：连续两次占位只发一次 DELETE', async () => {
    // 假 Prisma 的 INSERT 是全局计数的（第二次默认「撞车」），这里让两个键都占位成功
    const { guard, execCalls } = guardFor({ reacquired: true });
    for (const key of [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ]) {
      const { ctx } = makeCtx({
        method: 'POST',
        baseUrl: '/api',
        path: '/product/create',
        headers: { 'x-idempotency-key': key },
        body: { name: '建档' },
      });
      assert.equal(await guard.canActivate(ctx), true);
    }
    const deletes = execCalls.filter((c) => c.sql.includes('DELETE FROM idempotency_keys'));
    assert.equal(deletes.length, 1, '节流窗口内只清一次；清理不是时序敏感的活，晚几分钟没有语义差别');
  });
});
