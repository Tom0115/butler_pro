/**
 * 登录限流真库探针（2026-10-21 审计加固，坑 81）。
 *
 * 原实现是进程内存 Map：**重启即清零**（触发重启或赶上次部署就绕过限流）、
 * **多实例不共享**（水平扩容后每实例各算各的）——注释承诺的「15 分钟 10 次」
 * 在这两种情形下都不成立。本探针验证落库后这两条都不成立：
 *   1. 计数跨连接可见（等价于"多实例共享"：不同 client = 不同连接）
 *   2. 并发失败不丢计数（increment 是单条原子 SQL，不是读-改-写）
 *   3. 窗口过期后重置为 1（而不是累加成 N）
 *   4. cleanupExpired 能清掉过期行
 *
 * 安全性：只碰 login_attempts（运维态表，非业务事实），用 `__probe:` 前缀隔离，
 * 结束时删净。
 * 用法：pnpm --filter @butler/server probe:ratelimit
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { LoginRateLimiter } from '../src/common/security/login-rate-limiter.js';
import { DbRateLimitStore } from '../src/common/security/db-rate-limit-store.js';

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

function check(label: string, ok: boolean, detail = '') {
  if (!ok) {
    console.error(`probe:ratelimit FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

const WINDOW = 15 * 60 * 1000;
const KEY = '__probe:ratelimit__';

async function main() {
  const connectionString = resolveConnectionString();
  // 两个独立 client = 两个独立连接池，模拟"两个实例"
  const a = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const b = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  const limiterA = new LoginRateLimiter({
    maxFails: 5,
    windowMs: WINDOW,
    store: new DbRateLimitStore(a as never),
  });
  const limiterB = new LoginRateLimiter({
    maxFails: 5,
    windowMs: WINDOW,
    store: new DbRateLimitStore(b as never),
  });

  const t = Date.now();

  try {
    await a.$executeRaw`DELETE FROM login_attempts WHERE key LIKE '__probe:%'`;

    // ---- 1) 跨连接可见（多实例共享） ----
    for (let i = 0; i < 3; i++) await limiterA.recordFailure(KEY, t);
    const seenByB = await limiterB.size();
    const limitedB = await limiterB.isLimited(KEY, t);
    check(
      '计数跨连接可见（多实例共享同一份状态）',
      seenByB === 1 && limitedB === false,
      `B 侧看到 ${seenByB} 个 key，5 阈值下 3 次未限流=${!limitedB}`,
    );

    // ---- 2) 续到阈值后 B 侧也拒绝（真正共享） ----
    await limiterA.recordFailure(KEY, t);
    await limiterA.recordFailure(KEY, t);
    const nowLimitedB = await limiterB.isLimited(KEY, t);
    check('达到阈值后另一连接也拒绝（限流生效跨实例）', nowLimitedB === true);

    // ---- 3) 并发失败不丢计数 ----
    const KEY2 = '__probe:ratelimit:c__';
    const CONC = 20;
    await Promise.all(
      Array.from({ length: CONC }, (_, i) =>
        (i % 2 === 0 ? limiterA : limiterB).recordFailure(KEY2, t),
      ),
    );
    const [row] = await a.$queryRaw<Array<{ count: number }>>`
      SELECT count FROM login_attempts WHERE key = ${KEY2}`;
    check(
      `并发 ${CONC} 次失败计数不丢（原子 increment）`,
      row.count === CONC,
      `实际 count=${row.count}`,
    );

    // ---- 4) 窗口过期后重置为 1 ----
    const KEY3 = '__probe:ratelimit:w__';
    const tOld = t - WINDOW - 1000;
    await limiterA.recordFailure(KEY3, tOld);
    await limiterA.recordFailure(KEY3, tOld);
    const [before] = await a.$queryRaw<Array<{ count: number }>>`
      SELECT count FROM login_attempts WHERE key = ${KEY3}`;
    await limiterA.recordFailure(KEY3, t); // 新窗口
    const [after] = await a.$queryRaw<Array<{ count: number }>>`
      SELECT count FROM login_attempts WHERE key = ${KEY3}`;
    check(
      '窗口过期后计数重置为 1（不是累加）',
      before.count === 2 && after.count === 1,
      `过期前 ${before.count} → 新窗口后 ${after.count}`,
    );

    // ---- 5) cleanupExpired 清过期行 ----
    const removed = await limiterA.cleanupExpired(t);
    const [left] = await a.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM login_attempts WHERE window_start < ${new Date(t - WINDOW)}`;
    check('cleanupExpired 清掉过期行（防表无限增长）', left.n === 0, `清理 ${removed} 行，残留 ${left.n}`);

    console.log('probe:ratelimit PASS — 跨连接共享 / 并发不丢计数 / 窗口重置 / 过期清理 全部成立');
  } finally {
    await a.$executeRaw`DELETE FROM login_attempts WHERE key LIKE '__probe:%'`;
    const [left] = await a.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM login_attempts WHERE key LIKE '__probe:%'`;
    if (left.n !== 0) console.error(`  warn 探针残留 ${left.n} 行`);
    await a.$disconnect();
    await b.$disconnect();
  }
}

main().catch((err) => {
  console.error('probe:ratelimit FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
