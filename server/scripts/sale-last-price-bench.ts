import { Prisma } from '../src/generated/prisma-client/client.js';
import { PrismaService } from '../src/common/prisma/prisma.service.js';
import { resolveConnectionString } from './crud-probe-lib.js';

const ORDERS = 100000;
const ITEMS = 300000;
const PRODUCTS = Array.from({ length: 50 }, (_, i) => i + 1).join(',');

function executionTime(plan: string): string {
  const match = plan.match(/Execution Time: ([0-9.]+) ms/);
  return match?.[1] ?? 'unknown';
}

async function explain(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(`
    EXPLAIN (ANALYZE, BUFFERS)
    SELECT DISTINCT ON (i.product_id) i.product_id, i.unit_price, i.qty, o.sale_date, o.order_no
    FROM bench_items i
    JOIN bench_so o ON o.id = i.sales_order_id
    WHERE o.customer_id = 1
      AND o.status = 'completed'
      AND i.product_id IN (${PRODUCTS})
    ORDER BY i.product_id, o.sale_date DESC, o.id DESC, i.id DESC
  `);
  return rows.map((row: Record<string, unknown>) => String(Object.values(row)[0] ?? '')).join('\n');
}

async function main() {
  const prisma = new PrismaService({ connectionString: resolveConnectionString() });
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE bench_so (id bigserial PRIMARY KEY, customer_id bigint NOT NULL, status varchar(20) NOT NULL, sale_date date NOT NULL, order_no varchar(32) NOT NULL)`);
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE bench_items (id bigserial PRIMARY KEY, sales_order_id bigint NOT NULL, product_id bigint NOT NULL, unit_price numeric(12,2) NOT NULL, qty numeric(12,2) NOT NULL)`);
      await tx.$executeRawUnsafe(`INSERT INTO bench_so (customer_id, status, sale_date, order_no) SELECT (g % 100) + 1, 'completed', CURRENT_DATE - (g % 365), 'B' || g FROM generate_series(1, ${ORDERS}) g`);
      await tx.$executeRawUnsafe(`INSERT INTO bench_items (sales_order_id, product_id, unit_price, qty) SELECT ((g - 1) / 3) + 1, (g % 50) + 1, 10.00, 1.00 FROM generate_series(1, ${ITEMS}) g`);
      await tx.$executeRawUnsafe('CREATE INDEX bench_so_customer_idx ON bench_so(customer_id)');
      await tx.$executeRawUnsafe('CREATE INDEX bench_so_status_sale_date_idx ON bench_so(status, sale_date)');
      await tx.$executeRawUnsafe('CREATE INDEX bench_items_product_idx ON bench_items(product_id)');
      await tx.$executeRawUnsafe('ANALYZE bench_so');
      await tx.$executeRawUnsafe('ANALYZE bench_items');
      const baselinePlan = await explain(tx);
      await tx.$executeRawUnsafe('CREATE INDEX bench_so_customer_status_sale_date_id_idx ON bench_so(customer_id, status, sale_date, id)');
      await tx.$executeRawUnsafe('ANALYZE bench_so');
      const optimizedPlan = await explain(tx);
      console.log(JSON.stringify({ scale: { orders: ORDERS, items: ITEMS, customers: 100, products: 50 }, baselineMs: executionTime(baselinePlan), withCompositeMs: executionTime(optimizedPlan), baselinePlan, optimizedPlan }, null, 2));
    }, { timeout: 180000, maxWait: 10000 });
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => { console.error('probe:sale-last-price-bench FAIL —', e); process.exit(1); });