import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IdempotencyGuard } from './idempotency.guard.js';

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
 * 5. **回放数据损坏 → 删坏行并放行本次请求**，绝不抛（原来抛出去就是 500）
 * 6. pending → 返回"处理中"业务错（HTTP 200 + DATA_CONFLICT）
 */
interface RawCall {
  sql: string;
  params: unknown[];
}

function fakePrisma(opts: {
  existing?: { status: string; response: string | null } | null;
  inserted?: boolean;
} = {}) {
  const rawCalls: RawCall[] = [];
  const findUniqueCalls: unknown[] = [];
  const deleteManyCalls: unknown[] = [];
  const prisma = {
    $queryRaw: (strings: TemplateStringsArray, ...params: unknown[]) => {
      rawCalls.push({ sql: strings.join('?'), params });
      // 模拟 INSERT ... ON CONFLICT DO NOTHING RETURNING key
      return Promise.resolve(opts.inserted === false ? [] : [{ key: params[0] }]);
    },
    $executeRaw: (_s: TemplateStringsArray, ..._p: unknown[]) => Promise.resolve(0),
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
  return { prisma, rawCalls, findUniqueCalls, deleteManyCalls };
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

  it('回放数据损坏 → 删坏行并放行本次请求，绝不抛（原来会 500）', async () => {
    const { guard, deleteManyCalls } = guardFor({
      inserted: false,
      existing: { status: 'completed', response: '{"code":"OK",' }, // 半截 JSON
    });
    const { ctx } = makeCtx({
      method: 'POST',
      baseUrl: '/api',
      path: '/sale/create',
      headers: { 'x-idempotency-key': VALID_KEY },
    });
    assert.equal(await guard.canActivate(ctx), true, '损坏记录应放行本次请求');
    assert.equal(deleteManyCalls.length, 1, '坏行必须删掉，否则永远卡住这个键');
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
});
