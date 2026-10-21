/**
 * 时刻列语义探针（2026-10-21 审计，坑 76）：验证「同一事件的两个时刻列」关系正确。
 *
 * 背景：`sales_orders.completed_at`（出库生效）此前由 JS `new Date()` 赋值，而
 * `created_at` 是 DB 端 `@default(now())`。JS 取的是请求到达时刻，早于 INSERT，
 * 真库实测出现 completed_at 比 created_at 早 1~19ms 的「完成早于创建」倒挂。
 * 修法是把 completed_at 也交给 DB 默认值——PostgreSQL 的 `now()` 等价
 * `transaction_timestamp()`，同一事务内恒定，故两列逐字节相等。
 *
 * 本探针把这条语义钉死（用真实表 + 事务回滚，不留痕）：
 *   1. 新建单：completed_at 必须恰等于 created_at（不是"约等于"）
 *   2. 历史存量：只报告倒挂行数，不判失败——历史事实不篡改（见 REQUIREMENTS 3 节）
 *   3. schema 默认值存在性：防止有人把 @default(now()) 删回 JS 赋值
 *
 * 安全性：只在 TEMP 式临时表与实际 sales_orders 上做「插入后立即回滚」，业务表零改动。
 * 用法：pnpm --filter @butler/server probe:time
 */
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
    // ---- 1) 新建单：两列必须逐字节相等 ----
    // 在真实表上插入一张最小单（只填必填列）后强制回滚，业务表零改动。
    let same = false;
    let detail = '';
    try {
      await prisma.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<Array<{ same: boolean; delta: string }>>`
          INSERT INTO sales_orders (
            order_no, status, settlement, total_amount, tax_total, discount_amount,
            sale_date, creator_id, version, updated_at
          )
          VALUES (
            ${`__PROBE_${Date.now()}__`}, 'completed', 'cash', 0, 0, 0,
            CURRENT_DATE, (SELECT id FROM users ORDER BY id LIMIT 1), 0, CURRENT_TIMESTAMP
          )
          RETURNING completed_at = created_at AS same,
                    (EXTRACT(EPOCH FROM (created_at - completed_at)) * 1000)::text AS delta`;
        same = row.same;
        detail = `created_at - completed_at = ${Number(row.delta).toFixed(3)}ms`;
        throw new Error('__probe_rollback__'); // 强制回滚
      });
    } catch (e) {
      if ((e as Error).message !== '__probe_rollback__') throw e;
    }
    check(
      '新建单：completed_at ≡ created_at（同一事务时刻，无"完成早于创建"倒挂）',
      same,
      detail,
    );

    // ---- 2) schema 默认值仍在（防回退到 JS 赋值） ----
    const [def] = await prisma.$queryRaw<Array<{ default: string | null }>>`
      SELECT column_default AS default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sales_orders' AND column_name = 'completed_at'`;
    check(
      'schema：completed_at 保留 DB 默认值（CURRENT_TIMESTAMP）',
      def.default != null && /CURRENT_TIMESTAMP|now\(\)/i.test(def.default),
      `实测 default=${def.default}`,
    );

    // ---- 3) 历史存量：只报告，不判失败 ----
    const [legacy] = await prisma.$queryRaw<Array<{ inverted: number; total: number }>>`
      SELECT
        count(*) FILTER (WHERE completed_at IS NOT NULL AND completed_at < created_at)::int AS inverted,
        count(*)::int AS total
      FROM sales_orders`;
    console.log(
      `  info 历史存量：${legacy.inverted}/${legacy.total} 行 completed_at < created_at` +
        `（修复前写入的历史事实，按"不篡改历史"原则保留；新写入不再产生）`,
    );

    // ---- 4) 其它时刻列不倒挂（更新的单据 updated_at 不应早于 created_at） ----
    const [upd] = await prisma.$queryRaw<Array<{ inverted: number }>>`
      SELECT count(*) FILTER (WHERE updated_at < created_at)::int AS inverted FROM sales_orders`;
    check('sales_orders：updated_at 不早于 created_at', upd.inverted === 0, `倒挂 ${upd.inverted} 行`);

    console.log('probe:time PASS — 新建单两列恒等 / schema 默认值在位 / 更新链不倒挂');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('probe:time FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
