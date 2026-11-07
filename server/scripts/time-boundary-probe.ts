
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

    const [{ tz }] = await prisma.$queryRaw<Array<{ tz: string }>>`
      SELECT current_setting('TimeZone') AS tz`;
    check(`会话时区 = Etc/UTC（实测 ${tz}）`, tz === 'Etc/UTC');

    await prisma.$executeRaw`
      CREATE TEMP TABLE tz_boundary_probe (
        id int PRIMARY KEY,
        ts_col timestamptz(3),
        date_col date
      )`;

    const boundary = beijingDayStart('2026-10-20');
    await prisma.$executeRaw`INSERT INTO tz_boundary_probe VALUES (1, ${boundary}, ${'2026-10-20'}::date)`;
    const [row] = await prisma.$queryRaw<Array<{ ts_col: Date }>>`
      SELECT ts_col FROM tz_boundary_probe WHERE id = 1`;
    check(
      `ORM 写入/读回瞬间无损（${row.ts_col.toISOString()}）`,
      row.ts_col.toISOString() === '2026-10-19T16:00:00.000Z',
    );


    const tsDayCount = async (ymd: string) => {
      const start = beijingDayStart(ymd);
      const [r] = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM tz_boundary_probe
        WHERE ts_col >= ${start} AND ts_col < ${addDays(start, 1)}`;
      return r.n;
    };
    check('时刻列 ORM 窗：当日命中 1', (await tsDayCount('2026-10-20')) === 1);
    check('时刻列 ORM 窗：前日命中 0', (await tsDayCount('2026-10-19')) === 0);


    const [rawN] = await prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM tz_boundary_probe
      WHERE ts_col >= ${'2026-10-19T16:00:00.000Z'}::timestamptz
        AND ts_col < ${'2026-10-20T16:00:00.000Z'}::timestamptz`;
    check('时刻列 raw 窗（ISO 带 Z + ::timestamptz）：当日命中 1', rawN.n === 1);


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
