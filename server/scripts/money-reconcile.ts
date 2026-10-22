/**
 * 金额/数量对账（2026-10-22 审计）：把 money-reconcile.sql 变成**可自动化**的门禁。
 *
 * 为什么要有这个文件：SQL 脚本本身只能手工 psql 跑，而 money.md 写着"上线后每日定时跑"——
 * 文档承诺与代码事实不符，等于没有防线。这里把十个恒等式逐条执行并把"有差异行"变成
 * 非 0 退出码，任何 cron / 运维平台 / CI 都能直接当门禁用。
 *
 * 设计：
 * - 每条查询只取 count(*)（明细回看请直接用 .sql 文件），失败即打印是第几式。
 * - 只读，不写任何表。
 * - DATABASE_URL 优先取环境变量，其次 server/.env（与其它探针一致）。
 *
 * 用法：pnpm --filter @butler/server reconcile
 * 退出码：0 全部一致；1 存在差异（打印具体编号）。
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

/** 十个恒等式：编号 + 说明 + 只数差异行的 count 查询（与 .sql 文件逐条对应） */
const CHECKS: Array<{ id: string; name: string; sql: string }> = [
  {
    id: '①',
    name: '库存恒等式：inventories.qty = Σ inventory_records.change_qty',
    sql: `SELECT count(*)::int AS n FROM inventories i
          LEFT JOIN (SELECT product_id, SUM(change_qty) q FROM inventory_records GROUP BY product_id) s
            ON s.product_id = i.product_id
          WHERE i.qty <> COALESCE(s.q, 0)`,
  },
  {
    id: '②',
    name: '销售价税恒等式：tax_total = Σ行税额 且 total+discount = Σ行(amount+tax)',
    sql: `SELECT count(*)::int AS n FROM sales_orders o
          LEFT JOIN (SELECT sales_order_id, SUM(tax_amount) it, SUM(amount + tax_amount) ig
                     FROM sales_order_items GROUP BY sales_order_id) s ON s.sales_order_id = o.id
          WHERE o.tax_total <> COALESCE(s.it, 0)
             OR (o.total_amount + o.discount_amount) <> COALESCE(s.ig, 0)`,
  },
  {
    id: '③',
    name: '退货退款恒等式：return_amount = Σ行(amount+tax)',
    sql: `SELECT count(*)::int AS n FROM sale_return_orders o
          LEFT JOIN (SELECT return_order_id, SUM(amount + tax_amount) g
                     FROM sale_return_items GROUP BY return_order_id) s ON s.return_order_id = o.id
          WHERE o.return_amount <> COALESCE(s.g, 0)`,
  },
  {
    id: '④',
    name: '进货金额恒等式：total_amount = Σ行 amount',
    sql: `SELECT count(*)::int AS n FROM purchase_orders o
          LEFT JOIN (SELECT purchase_id, SUM(amount) g FROM purchase_items GROUP BY purchase_id) s
            ON s.purchase_id = o.id
          WHERE o.total_amount <> COALESCE(s.g, 0)`,
  },
  {
    id: '⑤',
    name: '流水结存链：after_qty = 该商品按 id 的累计 change_qty',
    sql: `SELECT count(*)::int AS n FROM (
            SELECT after_qty, SUM(change_qty) OVER (PARTITION BY product_id ORDER BY id) r
            FROM inventory_records) t
          WHERE t.after_qty <> t.r`,
  },
  {
    id: '⑥',
    name: '散客恒现结：customer_id 空 ⇒ settlement=cash',
    sql: `SELECT count(*)::int AS n FROM (
            SELECT 1 FROM sales_orders WHERE customer_id IS NULL AND settlement <> 'cash'
            UNION ALL
            SELECT 1 FROM sale_return_orders WHERE customer_id IS NULL AND settlement <> 'cash') x`,
  },
  {
    id: '⑦',
    name: '行级公式：amount=round2(qty×price)、tax=round2(amount×rate/100)',
    sql: `SELECT count(*)::int AS n FROM (
            SELECT 1 FROM sales_order_items
             WHERE amount <> ROUND(qty * unit_price, 2)
                OR tax_amount <> ROUND(amount * tax_rate / 100, 2)
            UNION ALL
            SELECT 1 FROM sale_return_items
             WHERE amount <> ROUND(qty * unit_price, 2)
                OR tax_amount <> ROUND(amount * tax_rate / 100, 2)
            UNION ALL
            SELECT 1 FROM purchase_items
             WHERE amount <> ROUND(qty * unit_price, 2)) x`,
  },
  {
    id: '⑧',
    name: '退货归属：客户与结算须与原单一致',
    sql: `SELECT count(*)::int AS n FROM sale_return_orders r
          JOIN sales_orders o ON o.id = r.sales_order_id
          WHERE r.customer_id IS DISTINCT FROM o.customer_id OR r.settlement <> o.settlement`,
  },
  {
    id: '⑨',
    name: '值域：write_off_amount>=0、期初欠款>0',
    sql: `SELECT count(*)::int AS n FROM (
            SELECT 1 FROM payments WHERE write_off_amount < 0
            UNION ALL
            SELECT 1 FROM opening_debts WHERE amount <= 0) x`,
  },
  {
    id: '⑩',
    name: '表头金额符号：应收/税额/优惠/退款/进货均非负',
    sql: `SELECT count(*)::int AS n FROM (
            SELECT 1 FROM sales_orders
             WHERE total_amount < 0 OR tax_total < 0 OR discount_amount < 0
            UNION ALL
            SELECT 1 FROM sale_return_orders WHERE return_amount < 0
            UNION ALL
            SELECT 1 FROM purchase_orders WHERE total_amount < 0) x`,
  },
];

async function main() {
  const connectionString = resolveConnectionString();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const failures: string[] = [];
  try {
    for (const c of CHECKS) {
      const [{ n }] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(c.sql);
      if (n === 0) {
        console.log(`  ok  ${c.id} ${c.name}`);
      } else {
        failures.push(`${c.id} ${c.name} → ${n} 行差异`);
        console.error(`  FAIL ${c.id} ${c.name} → ${n} 行差异（明细见 money-reconcile.sql）`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  if (failures.length > 0) {
    console.error(`\nreconcile FAIL — ${failures.length} 个恒等式存在差异：`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nreconcile PASS — 全部 ${CHECKS.length} 个恒等式 0 差异`);
}

main().catch((err) => {
  console.error('reconcile FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
