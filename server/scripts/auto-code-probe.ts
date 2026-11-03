/**
 * 商品自动编码探针（2026-11-03）：守「计数器水位 ≥ 现存 P 码最大序号」这条不变量。
 *
 * 背景：自动编码只信 product_code_counters（单条 INSERT ... ON CONFLICT +1），而水位是「外部状态」——
 * 计数器表被清、库从旧备份恢复、迁移 baseline 重建，都会让 seq 落后于 products 里已有的 P 码。
 * 一旦落后，自动建档每次都撞上别人的编码：用户改不了号（P+数字是保留段、手填被契约拒），
 * 而取号在事务外、失败也照样 +1，于是「一次失败只前进一位」，缺口几千时就等于长期不可用。
 * 兜底是两道：写路径的 writeWithAutoCode 撞号后把水位抬回再重取一次（自愈），以及本探针（把漂移挡在门禁里）。
 *
 * 判据（任一不满足即非 0 退出）：
 *  1) 计数器行存在，且 seq ≥ 现存 P 码最大序号（落后 = 生产即将撞号）。
 *  2) 自愈有效：把水位压到 0（模拟表被清）后 resyncAutoCodeCounter 必须把它抬回最大序号。
 *  3) 并发取号：N 个独立连接同时取号，全部成功、互不重复、水位正好前进 N（单条原子语句，无丢号无缺口）。
 *  4) 撞号自愈端到端：把水位压到「最大序号 - 1」让下一次取号必然撞上已存在的码，
 *     writeWithAutoCode 必须在第二次尝试拿到空号（库内无 P 码的空库跳过此条，仅打印提示）。
 *
 * 会写 product_code_counters，并把水位最终停在「最大序号 + 1」附近；烧号是设计允许的（取号在事务外），
 * 所以本探针只在 dev/CI 库上跑，不要对生产库跑。
 *
 * 用法：pnpm --filter @butler/server probe:auto-code
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma, PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../src/common/exceptions/biz.exception.js';
import {
  nextAutoCode,
  resyncAutoCodeCounter,
  writeWithAutoCode,
} from '../src/modules/product/item/product-code.js';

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
    console.error(`probe:auto-code FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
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

// 现存 P 码的最大序号（与取号口径同一份正则；空表按计数器起始值 1000 计，下一个号仍是 P1001）
async function maxExistingSeq(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<Array<{ max: bigint }>>`
    SELECT COALESCE(MAX(substring(code from 2)::bigint), 1000) AS max
      FROM products WHERE code ~* '^P[0-9]{1,18}$'`;
  return Number(rows[0].max);
}

async function codeExists(db: PrismaClient, code: string): Promise<boolean> {
  // 与库里的大小写唯一索引同一口径（lower(code)）：p1001 也占用 P1001
  const rows = await db.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM products WHERE lower(code) = lower(${code})`;
  return rows[0].n > 0;
}

async function main(): Promise<void> {
  const connectionString = resolveConnectionString();
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  // 取号要真并发：同一连接会被串行化，测不出原子性
  const clients = Array.from(
    { length: CONCURRENCY },
    () => new PrismaClient({ adapter: new PrismaPg({ connectionString }) }),
  );

  try {
    // 1) 计数器在、水位没落后
    const seq0 = await counterSeq(admin);
    const max0 = await maxExistingSeq(admin);
    check('计数器行存在（scope = product）', seq0 >= 0, 'product_code_counters 里没有 product 行');
    check(
      '水位 ≥ 现存 P 码最大序号（落后即生产将撞号）',
      seq0 >= max0,
      `seq=${seq0} 而库内已有 P${max0}`,
    );

    // 2) 自愈：压到 0 后必须抬回最大序号（幂等、只增不退）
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

    // 3) 并发取号：50 个独立连接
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

    // 4) 撞号自愈端到端：把水位压到「最大序号 - 1」，下一次取号必然撞上 P{max0}
    if (max0 > 1000) {
      await admin.$executeRaw`UPDATE product_code_counters SET seq = ${max0 - 1} WHERE scope = 'product'`;
      let attempts = 0;
      const { code } = await writeWithAutoCode(admin, {
        generated: true,
        take: () => nextAutoCode(admin),
        write: async (issued) => {
          attempts += 1;
          // 忠实模拟真实撞键：库内已有这个码就抛 CODE_EXISTS。真库上是 23505 → guardDb 按约束翻成 CODE_EXISTS 并打上 uniqueField 标签，
          // 自动号自愈只认这个标签（不带标签=认不出约束，不重试也不抬水位）
          if (await codeExists(admin, issued)) {
            throw new BizException(ERR.PRODUCT.CODE_EXISTS, `商品编码"${issued}"已存在`, {
              uniqueField: 'code',
            });
          }
          return issued;
        },
      });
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
    await Promise.all(clients.map((c) => c.$disconnect()));
    await admin.$disconnect();
  }
}

void main().catch((e) => {
  console.error('probe:auto-code FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
