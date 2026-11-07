











import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { ERR, USER_STATUS } from '@butler/api-contracts';
import { createApp } from '../dist/create-app.js';
import { PrismaService } from '../dist/modules/prisma/prisma.service.js';
import { metrics } from '../dist/common/metrics/metrics.js';
import type { JwtUserPayload } from '../dist/modules/auth/auth.decorators.js';

const HEADER = 'x-idempotency-key';
const NAME = '__probe:budget:预算耗尽';

const results: Array<{ ok: boolean; label: string }> = [];
function check(ok: boolean, label: string): void {
  results.push({ ok, label });
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
}

interface Reply {
  status: number;
  body: { code?: string; message?: string; data?: { id?: number }; details?: Record<string, unknown> };
  ms: number;
}

async function post(base: string, body: unknown, key: string, token: string): Promise<Reply> {
  const at = Date.now();
  const res = await fetch(`${base}/product/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [HEADER]: key, authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Reply['body'], ms: Date.now() - at };
}

async function boot(): Promise<NestExpressApplication> {
  const app = await createApp();
  await app.init();
  await app.listen(0);
  return app;
}

function baseUrlOf(app: NestExpressApplication): string {
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('监听随机端口失败');
  return `http://127.0.0.1:${address.port}/api`;
}


function setBudget(raw: string): void {
  process.env.REQUEST_TIMEOUT_MS = raw;
}

async function main() {
  const key = randomUUID();
  let token = '';
  let unitId = 0;


  setBudget('1');
  const app1 = await boot();
  const prisma = app1.get(PrismaService);
  try {
    const user = await prisma.user.findUnique({
      where: { username: process.env.PROBE_USERNAME ?? 'admin' },
      select: { id: true, username: true, name: true, tokenVersion: true, status: true },
    });
    if (!user) throw new Error('探针需要 admin 账号（可用 PROBE_USERNAME 覆盖）');
    if (user.status !== USER_STATUS.ENABLED) throw new Error('账号状态不是启用');
    const operator: JwtUserPayload = {
      sub: String(user.id),
      username: user.username,
      name: user.name,
      tokenVersion: user.tokenVersion,
    };
    token = await app1.get(JwtService).signAsync(operator);

    const unit = await prisma.unit.findFirst({
      where: { status: 'enabled' },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (!unit) throw new Error('库里没有启用中的单位，无法建档');
    unitId = Number(unit.id);

    const P = { name: NAME, unitId, salePrice: '1.00' };

    console.log('① 预算耗尽（守卫入口）→ 必须拒绝，且业务一次都没启动');
    const r1 = await post(baseUrlOf(app1), P, key, token);
    check(r1.status === 200, `仍走业务码协议（HTTP ${r1.status}）`);
    check(r1.body.code === ERR.SYSTEM.REQUEST_TIMEOUT, `业务码是 REQUEST_TIMEOUT（实际 ${r1.body.code}）`);
    check(r1.body.details?.idempotency === 'budget-exhausted', 'details.idempotency 说明是「预算耗尽」');
    check(r1.body.details?.stage === 'idempotency:entry', `details.stage 指向守卫入口（实际 ${String(r1.body.details?.stage)}）`);
    check(r1.ms < 3000, `没有被 45s 拖住（实测 ${r1.ms}ms）`);
    check(
      (await prisma.product.count({ where: { name: NAME } })) === 0,
      '业务没有执行（库里没有这条商品）',
    );
    check(
      (await prisma.idempotencyKey.count({ where: { key } })) === 0,
      '也没有占住幂等键（拒绝发生在任何 DB 往返之前）',
    );
    check(
      /request_budget_exhausted_total\{stage="idempotency:entry"\} 1/.test(metrics.render()),
      '指标 request_budget_exhausted_total 记到了，且带 stage 标签',
    );
  } finally {
    await app1.close();
  }


  setBudget('45000');
  const app2 = await boot();
  const prisma2 = app2.get(PrismaService);
  try {
    const P = { name: NAME, unitId, salePrice: '1.00' };
    const base = baseUrlOf(app2);

    console.log('② 正常预算下同键重试 → 一次成功，且只建一条');
    const r2 = await post(base, P, key, token);
    check(r2.body.code === ERR.OK, `提交成功（实际 ${r2.body.code}）`);
    check(typeof r2.body.data?.id === 'number', '返回了新建商品 id');
    check((await prisma2.product.count({ where: { name: NAME } })) === 1, '库里恰好 1 条');
    const row = await prisma2.idempotencyKey.findFirst({
      where: { key },
      select: { status: true, response: true },
    });
    check(row?.status === 'completed', `幂等行已回填 completed（实际 ${row?.status}）`);
    check(row?.response != null, '响应已落库（可回放）');

    console.log('③ 同键同内容再点一次 → 回放同一条，不新建');
    const r3 = await post(base, P, key, token);
    check(r3.body.code === ERR.OK, `回放成功（实际 ${r3.body.code}）`);
    check(r3.body.data?.id === r2.body.data?.id, '回放的 id 与首次一致');
    check((await prisma2.product.count({ where: { name: NAME } })) === 1, '仍然是 1 条');
  } finally {

    await prisma2.product.deleteMany({ where: { name: { startsWith: '__probe:budget:' } } });
    await prisma2.idempotencyKey.deleteMany({ where: { key } });
    await app2.close();
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(`\nprobe:request-budget FAIL — ${failed.length} 条断言不成立`);
    process.exitCode = 1;
    return;
  }
  console.log(
    '\nprobe:request-budget PASS — 预算耗尽的请求不执行业务、不占幂等键；正常预算下同键重试一次成功且不重复 全部成立',
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
