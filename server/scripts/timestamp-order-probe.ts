
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';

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
    console.error(`probe:time FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

async function main() {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: resolveConnectionString() }),
  });

  try {

    const [upd] = await prisma.$queryRaw<Array<{ inverted: number }>>`
      SELECT count(*) FILTER (WHERE updated_at < created_at)::int AS inverted FROM sales_orders`;
    check('sales_orders：updated_at 不早于 created_at', upd.inverted === 0, `倒挂 ${upd.inverted} 行`);

    console.log('probe:time PASS — 更新链不倒挂（时刻列只余 created_at/updated_at；completed_at 已退役删除）');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('probe:time FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
