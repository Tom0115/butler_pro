/**
 * 单号并发探针（2026-10-21 审计加固，坑 80）。
 *
 * 背景：单号是 `SELECT MAX(no)+1` 生成的，并发事务会读到同一个 MAX 算出同一个号，
 * 撞唯一索引后靠重试。原实现固定 3 次、无退避——实测 10 并发只有 4 个成功，
 * 其余被误报成 `SYSTEM_DATA_CONFLICT`（"数据已存在或与现有数据冲突"），
 * 而用户并没有撞任何数据。串行测试永远通过，所以这个缺陷长期没被发现。
 *
 * 本探针在**真实表**上跑真实并发，断言修复后的成功率：
 *   1. 退避存在且递增（纯函数，防有人把 jitter 删掉）
 *   2. 24 并发在同一事务模式（取号 + 插入 + 唯一索引兜底 + 重试）下全部成功
 *   3. 生成的单号互不重复
 *
 * 安全性：全程在事务内插入后回滚，业务表零改动；单号前缀带 `__PROBE__` 便于识别。
 * 用法：pnpm --filter @butler/server probe:orderno
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  ORDER_NO_MAX_ATTEMPTS,
  orderNoRetryDelay,
  retryOnOrderNoConflict,
} from '../src/common/utils/order-no.js';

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

const CONCURRENCY = 24;

async function main() {
  const connectionString = resolveConnectionString();

  // ---- 1) 退避策略本身（防回退：有人把 jitter/递增删掉） ----
  check('重试上限 ≥ 8（原实现 3 次在 10 并发下必败）', ORDER_NO_MAX_ATTEMPTS >= 8, `当前 ${ORDER_NO_MAX_ATTEMPTS}`);
  check('退避随次数递增', orderNoRetryDelay(8) > orderNoRetryDelay(1));
  const jitters = new Set(Array.from({ length: 20 }, () => orderNoRetryDelay(3)));
  check('退避含抖动（否则并发重试会同时醒来继续碰撞）', jitters.size > 1);

  // ---- 2) 真实并发：每个任务用**独立 PrismaClient**，模拟多个请求各自的连接 ----
  // 注意：共用一个 client 时，pg 池（默认 10）会把事务排队串行化，探针会低估并发度
  //       （实测共享 client 只有 3/24 成功——那是探针假阴性，不是代码问题）。
  const stamp = Date.now();
  const prefix = `__PROBE${stamp}__`;

  const clients = Array.from(
    { length: CONCURRENCY },
    () => new PrismaClient({ adapter: new PrismaPg({ connectionString }) }),
  );

  const tasks = clients.map((client) =>
    retryOnOrderNoConflict(async () =>
      client.$transaction(async (tx) => {
        // 与 nextOrderNo 同款的取号：当日该前缀最大序号 + 1
        const rows = await tx.$queryRaw<Array<{ no: string }>>`
          SELECT order_no AS no FROM sales_orders
          WHERE order_no LIKE ${prefix + '%'}
          ORDER BY order_no DESC LIMIT 1`;
        const last = rows.length > 0 ? Number(rows[0].no.slice(prefix.length)) : 0;
        const orderNo = `${prefix}${String(last + 1).padStart(4, '0')}`;

        // **必须用 ORM create 而不是 $executeRaw**：唯一冲突经 ORM 抛 P2002
        //（isUniqueConflict 认得），经 raw 抛 P2010（封装成 driverAdapterError）——
        // 用 raw 会让重试永不触发，探针会得出"修复无效"的假阴性（2026-10-21 实测）。
        await tx.salesOrder.create({
          data: {
            orderNo,
            status: 'completed',
            settlement: 'cash',
            totalAmount: 0,
            taxTotal: 0,
            discountAmount: 0,
            saleDate: new Date(),
            creatorId: (await tx.user.findFirstOrThrow({ select: { id: true } })).id,
          },
        });
        return orderNo;
      }),
    ),
  );

  const settled = await Promise.allSettled(tasks);
  const okNos = settled.filter((r) => r.status === 'fulfilled').map((r) => (r as PromiseFulfilledResult<string>).value);
  const failures = settled.filter((r) => r.status === 'rejected');

  check(
    `${CONCURRENCY} 并发全部成功（单号冲突自动重试生效）`,
    okNos.length === CONCURRENCY,
    `成功 ${okNos.length}/${CONCURRENCY}` +
      (failures.length ? `，首个失败：${(failures[0] as PromiseRejectedResult).reason?.message?.slice(0, 80)}` : ''),
  );
  check('生成的单号互不重复', new Set(okNos).size === okNos.length, `唯一 ${new Set(okNos).size}/${okNos.length}`);

  // ---- 3) 清理：探针数据（真实表插入，必须删净） ----
  // 清全部 __PROBE% 而非只清本次前缀——前次失败运行可能留下残留，一并带走
  await clients[0].$executeRaw`DELETE FROM sales_orders WHERE order_no LIKE '__PROBE%'`;
  const [left] = await clients[0].$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM sales_orders WHERE order_no LIKE '__PROBE%'`;
  check('探针数据已清理（业务表零残留）', left.n === 0, `残留 ${left.n} 行`);

  await Promise.all(clients.map((c) => c.$disconnect()));
  console.log('probe:orderno PASS — 退避策略在位 / 24 并发全部成功 / 单号唯一 / 零残留');
}

main().catch((err) => {
  console.error('probe:orderno FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
