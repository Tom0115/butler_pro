
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { guardDb } from '../src/common/prisma/translate-db-error.js';
import { isConcurrencyConflict, isLockTimeout, isWaitTimeout } from '../src/common/prisma/prisma-codes.js';
import { ERR } from '@butler/api-contracts';
import { CATEGORY_LOCK_WAIT, CATEGORY_STRUCTURE_LOCK } from '../src/modules/product/dictionaries/category.service.js';

const HOLD_MS = 12_000;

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

async function writeTx(db: PrismaClient) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${CATEGORY_LOCK_WAIT}, true)`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CATEGORY_STRUCTURE_LOCK})`;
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

    const baseline = Date.now();
    check('基线：无人占锁时写入顺利', (await writeTx(b)) === 'done');
    check('基线：耗时 < 2s', Date.now() - baseline < 2_000, `${Date.now() - baseline}ms`);

    const holder = a.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CATEGORY_STRUCTURE_LOCK})`;
        await sleep(HOLD_MS);
        return 'held';
      },
      { timeout: 20_000 },
    );

    await sleep(1_000);
    const started = Date.now();
    let caught: unknown = null;
    try {
      await writeTx(b);
    } catch (e) {
      caught = e;
    }
    const waited = Date.now() - started;

    check('占锁 12s 时另一端失败', caught !== null);
    check(
      `失败在 5s 量级（上限 ${FAIL_FAST_MAX_MS}ms）`,
      waited < FAIL_FAST_MAX_MS,
      `实测 ${waited}ms`,
    );
    check('失败原因是 55P03（锁等待超时）', isLockTimeout(caught), String(caught));
    check('不被误判为写冲突（死锁/序列化失败）', isConcurrencyConflict(caught) === false);
    check('被识别为可重试的瞬时节流', isWaitTimeout(caught));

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

    check(
      '文案区分「行锁被占用」而非笼统的操作繁忙',
      biz?.bizMessage === '该数据正被其他操作占用，请稍后重试',
      String(biz?.bizMessage),
    );

    check('占锁方正常退出', (await holder) === 'held');
    const after = Date.now();
    check('释放后新事务立刻拿到锁', (await writeTx(b)) === 'done');
    check('释放后耗时 < 1s', Date.now() - after < 1_000, `${Date.now() - after}ms`);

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
