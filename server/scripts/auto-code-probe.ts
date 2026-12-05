
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma, PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../src/common/exceptions/biz.exception.js';
import { nextAutoCode, resyncAutoCodeCounter } from '../src/modules/product/item/product-code-dispenser.js';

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
    throw new Error(`${label}${detail ? `（${detail}）` : ''}`);
  }
  console.log(`  ok ${label}`);
}

const CONCURRENCY = 50;

async function counterSeq(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    SELECT seq FROM product_code_counters WHERE scope = 'product'`;
  if (rows.length === 0) return -1;
  return Number(rows[0].seq);
}

async function maxExistingSeq(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<Array<{ max: bigint }>>`
    SELECT COALESCE(MAX(substring(code from 2)::bigint), 1000) AS max
      FROM products WHERE code ~* '^P[0-9]{1,18}$'`;
  return Number(rows[0].max);
}

async function codeExists(db: PrismaClient, code: string): Promise<boolean> {

  const rows = await db.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM products WHERE lower(code) = lower(${code})`;
  return rows[0].n > 0;
}

async function main(): Promise<void> {
  const connectionString = resolveConnectionString();
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  const clients = Array.from(
    { length: CONCURRENCY },
    () => new PrismaClient({ adapter: new PrismaPg({ connectionString }) }),
  );

  try {

    const seq0 = await counterSeq(admin);
    const max0 = await maxExistingSeq(admin);
    check('计数器行存在（scope = product）', seq0 >= 0, 'product_code_counters 里没有 product 行');
    check(
      '水位 ≥ 现存 P 码最大序号（落后即生产将撞号）',
      seq0 >= max0,
      `seq=${seq0} 而库内已有 P${max0}`,
    );

    await admin.$executeRaw`UPDATE product_code_counters SET seq = 0 WHERE scope = 'product'`;
    await resyncAutoCodeCounter(admin);
    const healed = await counterSeq(admin);
    check('水位压到 0 后自愈抬回最大序号', healed === max0, `seq=${healed} 期望 ${max0}`);
    await resyncAutoCodeCounter(admin);
    check(
      '自愈可重复调用且只增不退',
      (await counterSeq(admin)) === healed,
      '重复 resync 不该把水位推高或推低',
    );

    const before = await counterSeq(admin);
    const t0 = Date.now();
    const codes = await Promise.all(clients.map((c) => nextAutoCode(c)));
    const ms = Date.now() - t0;
    check(`${CONCURRENCY} 并发取号全部成功`, codes.length === CONCURRENCY, `实际 ${codes.length}`);
    check('取到的编码互不重复', new Set(codes).size === CONCURRENCY, `唯一 ${new Set(codes).size}`);
    check(
      '全部落在 P+数字形态',
      codes.every((c) => /^P[0-9]{1,18}$/.test(c)),
      `样例 ${codes.slice(0, 3).join(',')}`,
    );
    const afterConcurrent = await counterSeq(admin);
    check(
      '水位正好前进 N（单条原子语句，无丢号无缺口）',
      afterConcurrent === before + CONCURRENCY,
      `${before} → ${afterConcurrent}（期望 ${before + CONCURRENCY}）`,
    );
    const clash = await admin.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM products WHERE code IN (${Prisma.join(codes)})`;
    check(
      '并发取到的号没有一个撞上已有商品',
      clash[0].n === 0,
      `${clash[0].n} 个撞号；耗时 ${ms}ms`,
    );

    if (max0 > 1000) {
      await admin.$executeRaw`UPDATE product_code_counters SET seq = ${max0 - 1} WHERE scope = 'product'`;
      let attempts = 0;
      let code = '';
      for (;;) {
        const issued = await nextAutoCode(admin);
        attempts += 1;
        if (!(await codeExists(admin, issued))) {
          code = issued;
          break;
        }
        if (attempts >= 2) {
          throw new BizException(ERR.PRODUCT.CODE_EXISTS, `商品编码"${issued}"已存在`, {
            uniqueField: 'code',
          });
        }
        await resyncAutoCodeCounter(admin);
      }
      check('撞号后自愈重试（第二次取到空号）', attempts === 2, `实际尝试 ${attempts} 次`);
      check('自愈后拿到的号库内不存在', !(await codeExists(admin, code)), code);
      check(
        '自愈后水位 ≥ 最大序号（不会再次撞同一条）',
        (await counterSeq(admin)) >= max0,
        `seq=${await counterSeq(admin)} 最大序号 ${max0}`,
      );
    } else {
      console.log('  skip 撞号自愈端到端（库内没有 P 码，构造不出撞号；先自动建档一次再跑本探针）');
    }

    console.log(
      `probe:auto-code PASS — 水位 ≥ 现存 P 码（${await maxExistingSeq(admin)}）、自愈有效、${CONCURRENCY} 并发 ${ms}ms 无重复无缺口`,
    );
  } finally {
    await resyncAutoCodeCounter(admin).catch(() => undefined);
    await Promise.all(clients.map((c) => c.$disconnect()));
    await admin.$disconnect();
  }
}

void main().catch((e) => {
  console.error('probe:auto-code FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
