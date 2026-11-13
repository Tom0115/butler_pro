import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PRODUCT_STATUS } from '@butler/api-contracts';
import { ProductImportCommitService } from '../src/modules/product/import/product-import-commit.service.js';
import { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { nextAutoCode } from '../src/modules/product/item/product-shared.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

function fail(msg: string): never {
  throw new Error(msg);
}
let okCount = 0;
function expect(cond: boolean, msg: string): void {
  if (!cond) fail(msg);
  okCount += 1;
  console.log(`  ok ${msg}`);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const p = prisma as unknown as PrismaService;
const opLog = new OperationLogService(p);
const inventory = new InventoryService(p);
const inserter = new ProductInsertService(inventory);
const commitSvc = new ProductImportCommitService(p, inserter, opLog);

const OPERATOR = {
  sub: '1',
  userId: 1,
  username: 'probe',
  name: 'probe',
  tokenVersion: 0,
} as never;

const NAME_PREFIX = '探针锁导入';
const sfx = Math.random().toString(36).slice(2, 8);
const ROW_COUNT = 200;

async function counterLockCount(): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n
      FROM pg_locks l
      JOIN pg_class c ON c.oid = l.relation
     WHERE c.relname = 'product_code_counters'
       AND l.mode = 'RowExclusiveLock'
       AND l.granted
       AND l.pid <> pg_backend_pid()`;
  return rows[0].n;
}

async function main(): Promise<void> {
  const unit = await prisma.unit.findFirst({
    where: { status: 'enabled' },
    select: { id: true, name: true },
  });
  if (!unit) fail('库里没有启用单位，无法构造导入行');

  const rows = Array.from({ length: ROW_COUNT }, (_, i) => ({
    row: i + 1,
    code: '',
    name: `${NAME_PREFIX}${sfx}_${i}`,
    unitName: unit.name,
    salePrice: '1',
    initialQty: '1',
  }));
  const key = randomUUID();

  try {
    const importStarted = performance.now();
    const importPromise = commitSvc
      .commit({ rows, options: { duplicatePolicy: 'error' }, idempotencyKey: key }, OPERATOR, '127.0.0.1')
      .then((r) => ({ r, ms: performance.now() - importStarted }));

    await new Promise((resolve) => setTimeout(resolve, 150));
    const locked = await counterLockCount();
    expect(locked === 0, `导入主事务期间未持有商品计数器行锁（当前 ${locked}）`);

    const singleStarted = performance.now();
    const code = await nextAutoCode(prisma);
    const single = await prisma.$transaction((tx) =>
      inserter.insert(
        tx,
        {
          code,
          name: `${NAME_PREFIX}单人${sfx}`,
          aliases: [],
          spec: null,
          categoryId: null,
          brandId: null,
          unitId: unit.id,
          salePrice: '1',
          purchasePrice: null,
          minStock: null,
          maxStock: null,
          status: PRODUCT_STATUS.ENABLED,
          remark: null,
          initialQty: null,
          creatorId: 1n,
        },
        { codeGenerated: true },
        OPERATOR,
      ),
    );
    const singleMs = performance.now() - singleStarted;

    const { r: importRes, ms: importMs } = await importPromise;

    console.log(
      `  导入耗时=${importMs.toFixed(0)}ms，并发单条自动编码建品耗时=${singleMs.toFixed(0)}ms（比值 ${(singleMs / importMs).toFixed(3)}）`,
    );
    expect(importRes.summary.imported === ROW_COUNT, `导入 ${ROW_COUNT} 行全部成功（imported=${importRes.summary.imported}）`);
    expect(/^P[0-9]+$/.test(single.code), `并发单条建品拿到自动编码 ${single.code}`);
    expect(singleMs < importMs, `并发单条建品(${singleMs.toFixed(0)}ms) 未等整个导入(${importMs.toFixed(0)}ms)完成`);
    expect(singleMs < 500, `并发单条建品响应快速（${singleMs.toFixed(0)}ms < 500ms，未被子事务整片锁计数器阻塞）`);

    console.log(
      `probe:import-counter-lock PASS — 导入(${ROW_COUNT}行)期间其它自动编码建品不被计数器行锁阻塞（${okCount} 断言）`,
    );
  } finally {
    const prods = await prisma.product.findMany({
      where: { name: { startsWith: NAME_PREFIX } },
      select: { id: true },
    });
    const ids = prods.map((x) => x.id);
    if (ids.length) {
      await prisma.inventoryRecord.deleteMany({ where: { productId: { in: ids } } });
      await prisma.inventory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.productPriceHistory.deleteMany({ where: { productId: { in: ids } } });
      await prisma.product.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.idempotencyKey.deleteMany({ where: { key } });
    const left = await prisma.product.count({ where: { name: { startsWith: NAME_PREFIX } } });
    await prisma.$disconnect();
    if (left > 0) fail(`清理不干净，残留 ${left} 条探针商品`);
  }
}

main().catch((e: unknown) => {
  console.error('probe:import-counter-lock FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
