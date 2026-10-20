/**
 * 真库时区日界探针（testing.md 集成层，坑 73/⑪ 的端到端防线）：
 * 在临时表里造一条「北京零点整」边界记录（2026-10-19T16:00:00Z = 北京 2026-10-20 00:00），
 * 验证三类全链路口径——坑 73 实测（Prisma Date 参数按会话时区解释导致写入整体 -8h）
 * 就是本探针要拦的形态，任何一环漂移都会在这里爆掉：
 *   1. 会话时区：必须 Etc/UTC（compose command 钉死；非 UTC 会话写入即错 8h）
 *   2. ORM 写入/读回瞬间无损（Prisma Date 参数 ↔ timestamptz 列往返）
 *   3. 窗口口径正确分桶：时刻列 ORM 窗（beijingDayStart）/ 时刻列 raw 窗（ISO 带 Z +
 *      ::timestamptz）/ @db.Date 列窗（parseDate）各断言「当日窗口命中 1 条、前日窗口 0 条」
 * 只写 TEMP 表（连接级、断开即毁），不碰任何业务表。用法：pnpm --filter server probe:tz
 * （需 dev PG 在线；连接串取 DATABASE_URL，缺省回退 server/.env）
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { addDays, beijingDayStart, parseDate } from '../src/common/utils/date.js';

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
    console.error(`probe:tz FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

async function main() {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: resolveConnectionString() }),
  });

  try {
    // 1) 会话时区（坑 73 前提：非 UTC 会话写入/比较整体错 8h）
    const [{ tz }] = await prisma.$queryRaw<Array<{ tz: string }>>`
      SELECT current_setting('TimeZone') AS tz`;
    check(`会话时区 = Etc/UTC（实测 ${tz}）`, tz === 'Etc/UTC');

    await prisma.$executeRaw`
      CREATE TEMP TABLE tz_boundary_probe (
        id int PRIMARY KEY,
        ts_col timestamptz(3),
        date_col date
      )`;
    // 2) ORM 写入路径：JS Date 参数（北京 10-20 零点整）落 timestamptz 列，读回瞬间必须无损
    const boundary = beijingDayStart('2026-10-20');
    await prisma.$executeRaw`INSERT INTO tz_boundary_probe VALUES (1, ${boundary}, ${'2026-10-20'}::date)`;
    const [row] = await prisma.$queryRaw<Array<{ ts_col: Date }>>`
      SELECT ts_col FROM tz_boundary_probe WHERE id = 1`;
    check(
      `ORM 写入/读回瞬间无损（${row.ts_col.toISOString()}）`,
      row.ts_col.toISOString() === '2026-10-19T16:00:00.000Z',
    );

    // 3a) 时刻列 ORM 窗（beijingDayStart）：当日命中 1、前日 0（前日 0 拦「整体退一天」，坑 447）
    const tsDayCount = async (ymd: string) => {
      const start = beijingDayStart(ymd);
      const [r] = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM tz_boundary_probe
        WHERE ts_col >= ${start} AND ts_col < ${addDays(start, 1)}`;
      return r.n;
    };
    check('时刻列 ORM 窗：当日命中 1', (await tsDayCount('2026-10-20')) === 1);
    check('时刻列 ORM 窗：前日命中 0', (await tsDayCount('2026-10-19')) === 0);

    // 3b) 时刻列 raw 窗（ISO 带 Z 串 + ::timestamptz，report.service bounds 口径）
    const [rawN] = await prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM tz_boundary_probe
      WHERE ts_col >= ${'2026-10-19T16:00:00.000Z'}::timestamptz
        AND ts_col < ${'2026-10-20T16:00:00.000Z'}::timestamptz`;
    check('时刻列 raw 窗（ISO 带 Z + ::timestamptz）：当日命中 1', rawN.n === 1);

    // 3c) @db.Date 列窗（parseDate：零点对零点，坑 447）
    const dateDayCount = async (ymd: string) => {
      const start = parseDate(ymd);
      const [r] = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM tz_boundary_probe
        WHERE date_col >= ${start} AND date_col < ${addDays(start, 1)}`;
      return r.n;
    };
    check('@db.Date 列窗：当日命中 1', (await dateDayCount('2026-10-20')) === 1);
    check('@db.Date 列窗：前日命中 0', (await dateDayCount('2026-10-19')) === 0);

    console.log('probe:tz PASS — 会话时区/写入往返/三类窗口全部正确');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('probe:tz FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
