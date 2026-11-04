/**
 * 分类结构锁探针（2026-10-30）：验证「抢不到锁时快速让路」这件事真的成立。
 *
 * 为什么需要它：withStructureLock 里有两层时间预算——`SET LOCAL lock_timeout='5s'`（等锁上限）
 * 与 `$transaction({ timeout: 10_000 })`（事务存活上限）。两者都在 SQL 里、都只在真库才生效，
 * 单测只能证明"语句被发出去了"（桩里看不见 PG 的行为）。而这段代码一旦退化（比如把
 * set_config 删了、写成不带 true 的 SET 污染连接、或误把 55P03 当成写冲突），用户的表现
 * 是"点保存转十几秒才报繁忙"，日志里还是一句笼统的超时——没人会主动发现。
 *
 * 五条断言：
 *   1. 无人占锁时写入顺利（基线，证明断言不是恒真）
 *   2. 有人占锁 12s 时，另一端在 5s 量级失败（不是陪跑到事务过期）
 *   3. 失败原因是 55P03（锁等待超时），而不是 P2028 事务过期——日志能区分，用户看的是同一句
 *   4. guardDb 把这个**真实错误对象**翻成 200 业务码「操作繁忙」，不是 500
 *   5. 失败释放干净：占锁方一释放，新事务立刻拿到锁（不泄漏）；set_config 只对本事务生效
 *      （事后 SHOW lock_timeout 仍是连接默认 0，没有污染连接池里的连接）
 *
 * 安全性：只用咨询锁键 83001（与生产同一把）与一次只读 findMany，不写任何业务表；
 * 占锁方在 finally 里保证退出。
 * 用法：pnpm --filter @butler/server probe:category-lock（需 dev PG 在线）
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { guardDb } from '../src/common/prisma/guard-db.js';
import { isConcurrencyConflict, isLockTimeout, isTransientTimeout } from '../src/common/prisma/prisma-codes.js';
import { ERR } from '@butler/api-contracts';

const LOCK_KEY = 83001n;
const HOLD_MS = 12_000;
const LOCK_WAIT = '5s';
// 等锁上限 5s：留 3s 余量（连接获取、语句往返），超过 9s 说明根本没生效
const FAIL_FAST_MAX_MS = 9_000;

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
    console.error(`probe:category-lock FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 与 withStructureLock 同形的写事务：设等锁上限 → 抢咨询锁 → 读一次（模拟锁内干活）
async function writeTx(db: PrismaClient) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_WAIT}, true)`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
      await tx.category.findMany({ select: { id: true } });
      return 'done';
    },
    { timeout: 10_000, maxWait: 3_000 },
  );
}

async function main() {
  const connectionString = resolveConnectionString();
  const a = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const b = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    // 1. 基线：没人占锁时应当很快完成（否则后面的"变慢"断言没有意义）
    const baseline = Date.now();
    check('基线：无人占锁时写入顺利', (await writeTx(b)) === 'done');
    check('基线：耗时 < 2s', Date.now() - baseline < 2_000, `${Date.now() - baseline}ms`);

    // 2. 占锁方持锁 12s（超过 5s 的等锁上限、超过默认 5s 事务预算）
    const holder = a.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
        await sleep(HOLD_MS);
        return 'held';
      },
      { timeout: 20_000 },
    );

    await sleep(1_000); // 等占锁方真的拿到锁
    const started = Date.now();
    let caught: unknown = null;
    try {
      await writeTx(b);
    } catch (e) {
      caught = e;
    }
    const waited = Date.now() - started;

    // 3. 必须是快速失败，而不是等到事务过期
    check('占锁 12s 时另一端失败', caught !== null);
    check(
      `失败在 5s 量级（上限 ${FAIL_FAST_MAX_MS}ms）`,
      waited < FAIL_FAST_MAX_MS,
      `实测 ${waited}ms`,
    );
    check('失败原因是 55P03（锁等待超时）', isLockTimeout(caught), String(caught));
    check('不被误判为写冲突（死锁/序列化失败）', isConcurrencyConflict(caught) === false);
    check('被识别为可重试的瞬时节流', isTransientTimeout(caught));

    // 4. guardDb 把真实错误翻成 200 业务码（不是 500）
    let mapped: unknown = null;
    try {
      await guardDb(
        async () => {
          throw caught;
        },
        { context: 'probeCategoryLock' },
      );
    } catch (e) {
      mapped = e;
    }
    const biz = mapped as { bizCode?: string; bizMessage?: string; status?: number } | null;
    check('guardDb 翻成业务码 DATA_CONFLICT', biz?.bizCode === ERR.SYSTEM.DATA_CONFLICT, String(biz?.bizCode));
    // 2026-11-04：等锁超时不再与「事务活太久」「连接池排队」共用一句「操作繁忙」——
    // 三类的用户动作不同（等锁=稍后重试、事务超时=拆小操作、池排队=系统繁忙），文案分开才不误导排查
    check(
      '文案区分「行锁被占用」而非笼统的操作繁忙',
      biz?.bizMessage === '该数据正被其他操作占用，请稍后重试',
      String(biz?.bizMessage),
    );

    // 5. 占锁方释放后锁立刻可用（失败路径没有泄漏锁）
    check('占锁方正常退出', (await holder) === 'held');
    const after = Date.now();
    check('释放后新事务立刻拿到锁', (await writeTx(b)) === 'done');
    check('释放后耗时 < 1s', Date.now() - after < 1_000, `${Date.now() - after}ms`);

    // 6. set_config 是事务级的：没有把 5s 写进连接（连接池复用会污染别的业务）
    const rows = await b.$queryRaw<{ lock_timeout: string }[]>`SHOW lock_timeout`;
    check('连接级 lock_timeout 未被污染（仍为 0）', rows[0]?.lock_timeout === '0', rows[0]?.lock_timeout);

    console.log('probe:category-lock PASS — 等锁 5s 让路、映射为「行锁被占用」、失败不泄漏锁');
  } finally {
    await a.$disconnect();
    await b.$disconnect();
  }
}

main().catch((e) => {
  console.error('probe:category-lock FAIL —', e);
  process.exit(1);
});
