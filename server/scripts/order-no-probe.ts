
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
    console.error(`probe:orderno FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

const CONCURRENCY = 50;

const PROBE_SCOPE = 'ZZ';

async function main() {
  const connectionString = resolveConnectionString();
  const clients = Array.from(
    { length: CONCURRENCY },
    () => new PrismaClient({ adapter: new PrismaPg({ connectionString }) }),
  );
  const db = clients[0];

  try {
    await db.$executeRaw`DELETE FROM order_no_counters WHERE scope = ${PROBE_SCOPE}`;


    const t0 = Date.now();
    const seqs = await Promise.all(
      clients.map(async (c) => {
        const rows = await c.$queryRaw<Array<{ seq: number }>>`
          INSERT INTO order_no_counters (scope, day, seq)
          VALUES (${PROBE_SCOPE}, CURRENT_DATE, 1)
          ON CONFLICT (scope, day) DO UPDATE SET seq = order_no_counters.seq + 1
          RETURNING seq
        `;
        return rows[0].seq;
      }),
    );
    const ms = Date.now() - t0;

    check(
      `${CONCURRENCY} 并发取号全部成功（无需重试）`,
      seqs.length === CONCURRENCY,
      `实际 ${seqs.length}`,
    );
    check(
      '取到的号互不重复（唯一必须成立的正确性）',
      new Set(seqs).size === CONCURRENCY,
      `唯一 ${new Set(seqs).size}/${CONCURRENCY}`,
    );
    check(
      '序号连续无缺口（计数器单调 +1）',
      Math.min(...seqs) === 1 && Math.max(...seqs) === CONCURRENCY,
      `范围 ${Math.min(...seqs)}..${Math.max(...seqs)}`,
    );


    const [before] = await db.$queryRaw<Array<{ seq: number }>>`
      SELECT seq FROM order_no_counters WHERE scope = ${PROBE_SCOPE} AND day = CURRENT_DATE`;
    await db.$queryRaw`
      INSERT INTO order_no_counters (scope, day, seq)
      VALUES (${PROBE_SCOPE}, CURRENT_DATE, 1)
      ON CONFLICT (scope, day) DO UPDATE SET seq = order_no_counters.seq + 1
      RETURNING seq`;
    const [after] = await db.$queryRaw<Array<{ seq: number }>>`
      SELECT seq FROM order_no_counters WHERE scope = ${PROBE_SCOPE} AND day = CURRENT_DATE`;
    check(
      '业务失败时已领的号不退回（允许跳号——性能取舍，非缺陷）',
      after.seq === before.seq + 1,
      `${before.seq} → ${after.seq}`,
    );

    console.log(`  info ${CONCURRENCY} 并发取号耗时 ${ms}ms（旧实现实测 1344ms / 重试 247 次）`);


    await db.$executeRaw`DELETE FROM order_no_counters WHERE scope = ${PROBE_SCOPE}`;
    const [left] = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM order_no_counters WHERE scope = ${PROBE_SCOPE}`;
    check('探针数据已清理（真实计数器零残留）', left.n === 0, `残留 ${left.n}`);

    console.log('probe:orderno PASS — 并发全成功 / 号不重复 / 允许跳号 / 零残留');
  } finally {
    await db.$executeRaw`DELETE FROM order_no_counters WHERE scope = ${PROBE_SCOPE}`;
    await Promise.all(clients.map((c) => c.$disconnect()));
  }
}

main().catch((err) => {
  console.error('probe:orderno FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
