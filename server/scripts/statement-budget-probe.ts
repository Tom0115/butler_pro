/**
 * 预算下推 + 取连接有界 的真库探针（2026-11-03，方案 A 第二档）。
 *
 * 背景：应用侧的 45s 预算只让**我们**停止等待，管不到已经发出去的 SQL——
 * node-postgres 没有逐查询取消 API，服务端原来的刹车是连接串里写死的 statement_timeout=30s，
 * 既不知道「本请求还剩 3 秒」，也不会因为外层已经放弃而提前结束。于是出现
 * 「用户 45s 拿到超时、连接还被占着跑满 30s」。这一档让 PG 用同一个时钟：
 * 事务内 set_config('statement_timeout', 剩余预算, true)，到点由 PG 自己 cancel（57014）。
 *
 * 同时验证另一条真正无界的路：取连接。pg 默认 connectionTimeoutMillis=0 = 无限等，
 * 池被长事务占满时请求在客户端队列里排到天荒地老，而这期间一条 SQL 都没发出去
 * （statement_timeout 管不着），现象是「整站卡住、日志一片安静」。
 *
 * 本探针直接对真库（不经 HTTP）：
 *   1. 预算 300ms 时 SELECT pg_sleep(2) 在 ~300ms 被 PG 取消，原始码 57014，且被识别为「语句超时」
 *   2. 预算充足（5s）时同一条 200ms 语句正常跑完（下推不能误伤正常请求）
 *   3. 池只有 1 个连接且被占住时，并发查询在 ~连接上限 内失败（不是无限挂起），且被识别为「取连接超时」
 *
 * 安全性：只跑 SELECT，不写任何业务表。
 * 用法：pnpm --filter @butler/server probe:statement-budget（需 dev PG 已起）
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { requestAls } from '../src/common/logger/request-context.js';
import { withStatementBudget } from '../src/common/db/statement-budget.js';
import {
  isPoolConnectTimeout,
  isStatementTimeout,
  originalSqlState,
} from '../src/common/prisma/prisma-codes.js';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL 未配置（process.env 或 server/.env）');
  }
  return url;
}

function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) {
    console.error(`probe:statement-budget FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exitCode = 1;
    return;
  }
  console.log(`  ok ${label}${detail ? `（${detail}）` : ''}`);
}

// 在「本请求还剩 leftMs」的上下文里跑一段活，返回耗时与抛出的错误
async function underDeadline(
  leftMs: number,
  work: () => Promise<unknown>,
): Promise<{ elapsed: number; error: unknown }> {
  let error: unknown;
  const started = Date.now();
  await requestAls.run({ requestId: `probe-${leftMs}`, deadlineAt: started + leftMs }, async () => {
    try {
      await work();
    } catch (e) {
      error = e;
    }
  });
  return { elapsed: Date.now() - started, error };
}

async function main(): Promise<void> {
  const connectionString = resolveConnectionString();
  const db = new PrismaService(connectionString, 4, 300);
  await db.assertSessionTimezone();

  console.log('\n1) 预算下推给 PG：到点由 PG 取消语句（57014）');
  const slow = await underDeadline(300, () =>
    // 事务里先 set_config(statement_timeout=300)，然后跑一条 2 秒的语句
    withStatementBudget(db, (tx) => tx.$executeRaw`SELECT pg_sleep(2)`),
  );
  check(
    '预算 300ms 的 pg_sleep(2) 被取消，且识别为语句超时',
    isStatementTimeout(slow.error),
    `sqlstate=${String(originalSqlState(slow.error))} err=${slow.error instanceof Error ? slow.error.message : String(slow.error)}`,
  );
  check(
    '取消发生在预算附近（没有等满 2s，也没有等满连接串的 30s）',
    slow.elapsed < 1_200,
    `${slow.elapsed}ms`,
  );

  console.log('\n2) 预算充足时不误伤：200ms 的语句正常跑完');
  const fast = await underDeadline(5_000, () =>
    withStatementBudget(db, (tx) => tx.$executeRaw`SELECT pg_sleep(0.2)`),
  );
  check('预算 5s 时 pg_sleep(0.2) 正常返回', fast.error === undefined, fast.error instanceof Error ? fast.error.message : '');
  check('耗时在 200ms 量级', fast.elapsed >= 200 && fast.elapsed < 2_000, `${fast.elapsed}ms`);

  console.log('\n3) 取连接有界：池被占满时快速失败，而不是无限排队');
  const solo = new PrismaService(connectionString, 1, 300);
  await solo.$queryRaw`SELECT 1`; // 先把唯一那条连接建出来
  const holding = solo.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_sleep(1.5)`;
    },
    { timeout: 5_000 },
  );
  // 等占用真正开始（否则并发查询可能抢在长事务之前拿到连接）
  await new Promise((resolve) => setTimeout(resolve, 150));
  const blocked = await underDeadline(5_000, () => solo.$queryRaw`SELECT 1`);
  check(
    '池满时第 2 个查询被识别为取连接排队超时',
    isPoolConnectTimeout(blocked.error),
    blocked.error instanceof Error ? blocked.error.message : String(blocked.error),
  );
  check('排队有界：在连接排队上限附近失败，不是挂到 1.5s 之后', blocked.elapsed < 1_200, `${blocked.elapsed}ms`);
  await holding;

  await db.$disconnect();
  await solo.$disconnect();

  if (process.exitCode === 1) {
    console.error('\nprobe:statement-budget FAIL');
    return;
  }
  console.log('\nprobe:statement-budget PASS');
}

void main().catch((e: unknown) => {
  console.error('probe:statement-budget FAIL', e);
  process.exitCode = 1;
});
