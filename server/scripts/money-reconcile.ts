/**
 * 金额/数量对账（2026-10-22 审计）：把十式恒等式变成**可自动化**的门禁。
 *
 * 为什么要有这个文件：SQL 脚本本身只能手工 psql 跑，而 money.md 写着"每日定时跑"——
 * 文档承诺与代码事实不符，等于没有防线。
 *
 * 两种运行形态（**同一份 CHECKS 是唯一源头**，不是两份手写 SQL）：
 *  1) `pnpm reconcile`      —— 直连 DATABASE_URL 逐条执行，有差异即非 0 退出（CI 用）
 *  2) `pnpm reconcile:emit` —— 导出纯 psql 版本（`--emit`），供**生产宿主机 cron** 用。
 *     生产的 app 容器可能没起（或不该为了跑对账去起），而 postgres 容器一直在；
 *     所以生产走 `docker compose exec -T postgres psql`，与 backup.sh 同形态。
 *
 * 为什么导出而不是手写两份：恒等式一旦分叉，就会出现"CI 绿、生产红"或反之，而
 * 对账脚本出错本身没人能发现（它只会一直说 PASS）。导出后配一个 `--check` 校验
 * 仓库里的 .sql 与 CHECKS 一致，防止有人只改一边。
 *
 * 用法：
 *   pnpm --filter @butler/server reconcile                 # 执行（CI/开发）
 *   pnpm --filter @butler/server reconcile --emit          # 打印 psql 版到 stdout
 *   pnpm --filter @butler/server reconcile --check         # 校验 .sql 与 CHECKS 同步
 */
import { readFileSync, writeFileSync } from 'node:fs';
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

/**
 * 十个恒等式：编号 + 说明 + **明细查询**（返回差异行，供人工排查）。
 * 这是唯一源头：
 *  - 执行时包一层 `SELECT count(*)` 只数差异行（CI 门禁看 0 不 0）
 *  - `--emit` 时原样拼成 psql 脚本（生产 cron 用，能直接看到是哪几行错）
 */
const CHECKS: Array<{ id: string; name: string; detailSql: string }> = [
  {
    id: '①',
    name: '库存恒等式：inventories.qty = Σ inventory_records.change_qty',
    detailSql: `SELECT p.code, p.name, i.qty AS book_qty, COALESCE(s.flow_qty, 0) AS flow_qty
FROM inventories i
JOIN products p ON p.id = i.product_id
LEFT JOIN (
  SELECT product_id, SUM(change_qty) AS flow_qty
  FROM inventory_records
  GROUP BY product_id
) s ON s.product_id = i.product_id
WHERE i.qty <> COALESCE(s.flow_qty, 0)`,
  },
  {
    id: '②',
    name: '销售价税恒等式：tax_total = Σ行税额 且 total+discount = Σ行(amount+tax)',
    detailSql: `SELECT o.order_no, o.status::text AS status,
       o.total_amount, o.tax_total, o.discount_amount,
       COALESCE(s.item_tax, 0) AS item_tax,
       COALESCE(s.item_gross, 0) AS item_gross
FROM sales_orders o
LEFT JOIN (
  SELECT sales_order_id, SUM(tax_amount) AS item_tax, SUM(amount + tax_amount) AS item_gross
  FROM sales_order_items
  GROUP BY sales_order_id
) s ON s.sales_order_id = o.id
WHERE o.tax_total <> COALESCE(s.item_tax, 0)
   OR (o.total_amount + o.discount_amount) <> COALESCE(s.item_gross, 0)`,
  },
  {
    id: '③',
    name: '退货退款恒等式：return_amount = Σ行(amount+tax)',
    detailSql: `SELECT o.return_no, o.status::text AS status, o.return_amount,
       COALESCE(s.item_gross, 0) AS item_gross
FROM sale_return_orders o
LEFT JOIN (
  SELECT return_order_id, SUM(amount + tax_amount) AS item_gross
  FROM sale_return_items
  GROUP BY return_order_id
) s ON s.return_order_id = o.id
WHERE o.return_amount <> COALESCE(s.item_gross, 0)`,
  },
  {
    id: '④',
    name: '进货金额恒等式：total_amount = Σ行 amount',
    detailSql: `SELECT o.order_no, o.status::text AS status, o.total_amount,
       COALESCE(s.item_amount, 0) AS item_amount
FROM purchase_orders o
LEFT JOIN (
  SELECT purchase_id, SUM(amount) AS item_amount
  FROM purchase_items
  GROUP BY purchase_id
) s ON s.purchase_id = o.id
WHERE o.total_amount <> COALESCE(s.item_amount, 0)`,
  },
  {
    id: '⑤',
    name: '流水结存链：after_qty = 该商品按 id 的累计 change_qty',
    detailSql: `SELECT t.id, t.product_id, t.after_qty, t.running
FROM (
  SELECT id, product_id, after_qty,
         SUM(change_qty) OVER (PARTITION BY product_id ORDER BY id) AS running
  FROM inventory_records
) t
WHERE t.after_qty <> t.running`,
  },
  {
    id: '⑥',
    name: '散客恒现结：customer_id 空 ⇒ settlement=cash',
    detailSql: `SELECT 'sales' AS src, order_no AS doc_no, settlement::text FROM sales_orders
WHERE customer_id IS NULL AND settlement <> 'cash'
UNION ALL
SELECT 'return', return_no, settlement::text FROM sale_return_orders
WHERE customer_id IS NULL AND settlement <> 'cash'`,
  },
  {
    id: '⑦',
    name: '行级公式：amount=round2(qty×price)、tax=round2(amount×rate/100)',
    detailSql: `SELECT 'sales' AS src, i.id, i.qty, i.unit_price, i.amount, i.tax_amount, i.tax_rate,
       ROUND(i.qty * i.unit_price, 2) AS expect_amount,
       ROUND(i.amount * i.tax_rate / 100, 2) AS expect_tax
FROM sales_order_items i
WHERE i.amount <> ROUND(i.qty * i.unit_price, 2)
   OR i.tax_amount <> ROUND(i.amount * i.tax_rate / 100, 2)
UNION ALL
SELECT 'return', i.id, i.qty, i.unit_price, i.amount, i.tax_amount, i.tax_rate,
       ROUND(i.qty * i.unit_price, 2),
       ROUND(i.amount * i.tax_rate / 100, 2)
FROM sale_return_items i
WHERE i.amount <> ROUND(i.qty * i.unit_price, 2)
   OR i.tax_amount <> ROUND(i.amount * i.tax_rate / 100, 2)
UNION ALL
SELECT 'purchase', i.id, i.qty, i.unit_price, i.amount, 0, 0,
       ROUND(i.qty * i.unit_price, 2), 0
FROM purchase_items i
WHERE i.amount <> ROUND(i.qty * i.unit_price, 2)`,
  },
  {
    id: '⑧',
    name: '退货归属：客户与结算须与原单一致',
    detailSql: `SELECT r.return_no, r.customer_id AS return_customer, o.customer_id AS sale_customer,
       r.settlement::text AS return_settlement, o.settlement::text AS sale_settlement
FROM sale_return_orders r
JOIN sales_orders o ON o.id = r.sales_order_id
WHERE r.customer_id IS DISTINCT FROM o.customer_id
   OR r.settlement <> o.settlement`,
  },
  {
    id: '⑨',
    name: '值域：write_off_amount>=0、期初欠款>0',
    detailSql: `SELECT 'payment' AS src, id, write_off_amount AS amt FROM payments WHERE write_off_amount < 0
UNION ALL
SELECT 'opening', id, amount FROM opening_debts WHERE amount <= 0`,
  },
  {
    id: '⑩',
    name: '表头金额符号：应收/税额/优惠/退款/进货均非负',
    detailSql: `SELECT 'sales' AS src, order_no AS doc_no, total_amount AS amt FROM sales_orders WHERE total_amount < 0
UNION ALL
SELECT 'sales_tax', order_no, tax_total FROM sales_orders WHERE tax_total < 0
UNION ALL
SELECT 'sales_discount', order_no, discount_amount FROM sales_orders WHERE discount_amount < 0
UNION ALL
SELECT 'return', return_no, return_amount FROM sale_return_orders WHERE return_amount < 0
UNION ALL
SELECT 'purchase', order_no, total_amount FROM purchase_orders WHERE total_amount < 0`,
  },
];

const SQL_PATH = join(process.cwd(), 'scripts', 'money-reconcile.sql');

/**
 * 由 CHECKS 生成 psql 脚本。**一份文件同时满足两种用法**：
 *  - 人看明细：每式一段普通 SELECT，违规行直接列出来
 *  - 机器判定：末尾一个 DO 块逐式 `count(*)`，非 0 就 `RAISE EXCEPTION`（psql 退出码非 0）
 *
 * 为什么把判定也生成进来：否则 cron 包装脚本得自己再内联一遍 SQL 才能数行数——
 * 那就是第二份源头，必然与 CHECKS 漂移，而漂移后对账会一直"绿"（它只报告没差异）。
 * 现在包装脚本退化为一次 `psql -f`，判定逻辑只有一处。
 */
function renderSql(): string {
  const parts = [
    '-- ============================================================================',
    '-- 金额/数量链路对账脚本（只读）：上线前与每次口径改动后执行。',
    '--',
    '-- ⚠️ 本文件由 `pnpm --filter @butler/server reconcile:emit` 生成，请勿手改。',
    '--    改恒等式请改 scripts/money-reconcile.ts 的 CHECKS，再重新 emit。',
    '--    （`pnpm --filter @butler/server reconcile:check` 会校验两者一致）',
    '--',
    '-- 两种用法：',
    '--  1) 人看明细（列出违规行）：',
    '--     docker compose exec -T postgres psql -U butler_app -d butler \\',
    '--       -v ON_ERROR_STOP=1 -f - < server/scripts/money-reconcile.sql',
    '--  2) 自动判定（有差异即非 0 退出，cron/CI 用）：',
    '--     scripts/money-reconcile.sh  （或 .ps1，内部就是第 1 种用法 + 看退出码）',
    '--',
    '-- 末尾 DO 块会逐式数差异行；任一非 0 即 RAISE EXCEPTION → psql 非 0 退出。',
    '--',
    `-- 共 ${CHECKS.length} 式：` + CHECKS.map((c) => c.id).join(' '),
    '-- ============================================================================',
    '',
  ];
  for (const c of CHECKS) {
    parts.push(`-- ${c.id} ${c.name}`);
    parts.push(`${c.detailSql};`);
    parts.push('');
  }

  // 判定块：只依赖 CHECKS，不另写一遍 SQL 语义
  parts.push('-- ============================================================================');
  parts.push('-- 自动判定：逐式数差异行，任一非 0 即失败（勿删本块，cron/CI 靠它的退出码）');
  parts.push('-- ============================================================================');
  parts.push('DO $reconcile$');
  parts.push('DECLARE');
  parts.push('  n int;');
  parts.push('  failed text[] := ARRAY[]::text[];');
  parts.push('BEGIN');
  for (const c of CHECKS) {
    const oneLine = c.detailSql.replace(/\s+/g, ' ').trim();
    parts.push(
      `  SELECT count(*) INTO n FROM (${oneLine}) diff;\n` +
        `  IF n <> 0 THEN\n` +
        `    failed := failed || ('${c.id} ${c.name.replace(/'/g, "''")} → ' || n || ' 行差异');\n` +
        `    RAISE WARNING '% % 存在 % 行差异', '${c.id}', '${c.name.replace(/'/g, "''")}', n;\n` +
        `  END IF;`,
    );
  }
  parts.push('  IF array_length(failed, 1) IS NOT NULL THEN');
  parts.push(`    RAISE EXCEPTION '对账失败（% 个恒等式有差异）：%', array_length(failed, 1), array_to_string(failed, ' | ');`);
  parts.push('  END IF;');
  parts.push(`  RAISE NOTICE 'reconcile ok —— ${CHECKS.length} 个恒等式全部 0 差异';`);
  parts.push('END $reconcile$;');
  parts.push('');
  return parts.join('\n');
}

/** 执行模式：逐式数差异行 */
async function runChecks(): Promise<void> {
  const connectionString = resolveConnectionString();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const failures: string[] = [];
  try {
    for (const c of CHECKS) {
      // 包一层 count：只看"有没有差异"，明细由 .sql / --emit 版本提供
      const [{ n }] = await prisma.$queryRawUnsafe<Array<{ n: bigint | number }>>(
        `SELECT count(*)::int AS n FROM (${c.detailSql}) diff`,
      );
      if (Number(n) === 0) {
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

/** 校验 .sql 与 CHECKS 同步（防止有人只改一边，导致 CI 与生产判断不一致） */
function checkSqlInSync(): void {
  let actual: string;
  try {
    actual = readFileSync(SQL_PATH, 'utf-8');
  } catch {
    console.error(`reconcile --check FAIL — 找不到 ${SQL_PATH}，请先执行 --emit`);
    process.exit(1);
  }
  const expected = renderSql();
  const norm = (s: string) => s.replace(/\r\n/g, '\n').trim();
  if (norm(actual) !== norm(expected)) {
    console.error('reconcile --check FAIL — money-reconcile.sql 与 CHECKS 不一致');
    console.error('  修复：pnpm --filter @butler/server reconcile --emit');
    console.error('  （恒等式改在 money-reconcile.ts，.sql 是生成物）');
    process.exit(1);
  }
  console.log(`reconcile --check PASS — .sql 与 ${CHECKS.length} 式 CHECKS 一致`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--emit')) {
    const sql = renderSql();
    if (args.includes('--write')) {
      writeFileSync(SQL_PATH, sql, 'utf-8');
      console.log(`已写入 ${SQL_PATH}（${CHECKS.length} 式）`);
    } else {
      process.stdout.write(sql);
    }
    return;
  }
  if (args.includes('--check')) {
    checkSqlInSync();
    return;
  }
  await runChecks();
}

main().catch((err) => {
  console.error('reconcile FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
