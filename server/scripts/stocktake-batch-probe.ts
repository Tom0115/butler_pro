
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';


import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { dupKeyOf } from '../src/modules/product/item/product-duplicate.js';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';

const TAG = '__probe:stocktake__';
const ROW_COUNT = 400;
const SMALL_COUNT = 100;

const BATCH_BUDGET_MS = 1500;



const MARGINAL_MS_PER_ROW = 2;

const fail = (msg: string): never => {
  console.error(`probe:stocktake FAIL — ${msg}`);
  process.exit(1);
};

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) throw new Error('DATABASE_URL 未配置');
  return url;
}


async function purgeProbes(db: PrismaClient): Promise<void> {
  const rows = await db.$queryRaw<Array<{ id: bigint }>>`
    SELECT id FROM products WHERE name LIKE ${`${TAG}%`}`;
  for (const r of rows) {
    await db.$executeRaw`DELETE FROM inventory_records WHERE product_id = ${r.id}`;
    await db.$executeRaw`DELETE FROM inventories WHERE product_id = ${r.id}`;
    await db.$executeRaw`DELETE FROM products WHERE id = ${r.id}`;
  }
}

async function main(): Promise<void> {
  const connectionString = resolveConnectionString();
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const prisma = new PrismaService(connectionString);
  const inventory = new InventoryService(prisma);

  try {
    await purgeProbes(db);

    const unit = await db.unit.findFirst({ select: { id: true } });
    if (!unit) fail('没有可用单位，无法建测试商品');


    const stamp = Date.now().toString().slice(-6);
    const products: Array<{ id: number; idx: number }> = [];
    for (let i = 0; i < ROW_COUNT; i++) {
      const p = await db.product.create({
        data: {
          code: `P${stamp}${String(i).padStart(4, '0')}`.slice(0, 32),
          name: `${TAG}${i}`,
          unitId: unit.id,
          salePrice: '1.00',
          status: 'enabled',
          searchText: 'probe stocktake',

          dupKey: dupKeyOf(`${TAG}${i}`, null, null),
        },
        select: { id: true },
      });
      products.push({ id: Number(p.id), idx: i });
    }

    await prisma.$transaction(async (tx) => {
      await inventory.changeStockBatch(
        tx,
        products.map((p) => ({
          productId: p.id,
          changeQty: '10.00',
          bizType: INVENTORY_BIZ_TYPES.INIT,
          remark: TAG,
        })),
      );
    });
    const seeded = await db.$queryRaw<Array<{ n: number; q: string }>>`
      SELECT count(*)::int AS n, COALESCE(SUM(qty), 0)::text AS q FROM inventories
      WHERE product_id IN (SELECT id FROM products WHERE name LIKE ${`${TAG}%`})`;
    if (seeded[0]!.n !== ROW_COUNT || seeded[0]!.q === null) {
      fail(`期初批量写异常：行数 ${seeded[0]!.n}（期望 ${ROW_COUNT}）`);
    }
    console.log(`  ok  批量期初：${ROW_COUNT} 行一次提交写入（含流水 ${ROW_COUNT} 条）`);


    const bigInputs = products.map((p) => ({
      productId: p.id,

      changeQty: p.idx % 2 === 0 ? '1.50' : '-0.50',
      bizType: INVENTORY_BIZ_TYPES.STOCKTAKE,
      bizId: 999_000 + p.idx,
      operatorId: 1,
      remark: '盘点调整',
    }));
    const t0 = performance.now();
    await prisma.$transaction(
      async (tx) => {
        await inventory.changeStockBatch(tx, bigInputs);
      },
      { timeout: 30_000, maxWait: 5_000 },
    );
    const bigMs = performance.now() - t0;
    if (bigMs > BATCH_BUDGET_MS) {
      fail(
        `400 行批量提交耗时 ${bigMs.toFixed(0)}ms，超过预算 ${BATCH_BUDGET_MS}ms——逐行实现回退了？`,
      );
    }
    console.log(`  ok  400 行批量提交 ${bigMs.toFixed(0)}ms（逐行实现约 3800ms，预算 ${BATCH_BUDGET_MS}ms）`);


    const identity = await db.$queryRaw<Array<{ bad: number; checked: number }>>`
      WITH p AS (
        SELECT id FROM products WHERE name LIKE ${`${TAG}%`}
      ), chk AS (
        SELECT i.product_id,
               i.qty,
               (SELECT r.after_qty FROM inventory_records r
                 WHERE r.product_id = i.product_id ORDER BY r.id DESC LIMIT 1) AS last_after
        FROM inventories i JOIN p ON p.id = i.product_id
      )
      SELECT count(*)::int AS checked,
             count(*) FILTER (WHERE qty IS DISTINCT FROM last_after)::int AS bad
      FROM chk`;
    if (identity[0]!.bad !== 0) {
      fail(`A1 恒等式破了：${identity[0]!.bad}/${identity[0]!.checked} 行 inventories.qty ≠ 末条流水 after_qty`);
    }
    console.log(`  ok  A1 恒等式：${identity[0]!.checked} 行 qty = 末条流水 after_qty`);


    const chain = await db.$queryRaw<Array<{ pid: bigint; change: string; after: string; prev: string }>>`
      WITH seq AS (
        SELECT product_id, change_qty, after_qty,
               LAG(after_qty) OVER (PARTITION BY product_id ORDER BY id) AS prev
        FROM inventory_records
        WHERE product_id IN (SELECT id FROM products WHERE name LIKE ${`${TAG}%`})
      )
      SELECT product_id AS pid, change_qty::text AS change, after_qty::text AS after,
             COALESCE(prev, '0')::text AS prev
      FROM seq WHERE prev IS NOT NULL`;
    let broken = 0;
    for (const row of chain) {
      const expected = (Number(row.prev) + Number(row.change)).toFixed(2);
      if (expected !== row.after) broken++;
    }
    if (broken > 0) fail(`流水链断裂：${broken} 条的 (前值+变动) ≠ 后值`);
    console.log(`  ok  流水链 ${chain.length} 条：前值 + 变动 = 后值（Decimal 无尾差）`);


    const beforeZero = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM inventory_records
      WHERE product_id IN (SELECT id FROM products WHERE name LIKE ${`${TAG}%`})`;
    await prisma.$transaction(async (tx) => {
      await inventory.changeStockBatch(tx, [
        { productId: products[0]!.id, changeQty: '0.00', bizType: INVENTORY_BIZ_TYPES.STOCKTAKE, remark: TAG },
        { productId: products[1]!.id, changeQty: '0', bizType: INVENTORY_BIZ_TYPES.STOCKTAKE, remark: TAG },
      ]);
    });
    const afterZero = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM inventory_records
      WHERE product_id IN (SELECT id FROM products WHERE name LIKE ${`${TAG}%`})`;


    const zeroAdded = afterZero[0]!.n - beforeZero[0]!.n;
    if (zeroAdded > 2) fail(`零变动请求多写了 ${zeroAdded} 条流水（期望 ≤ 2）`);
    console.log('  ok  零变动请求不会放大流水（≤ 输入行数）');


    const target = products[2]!;
    const beforeMerge = await db.$queryRaw<Array<{ n: number; q: string }>>`
      SELECT count(*)::int AS n, (SELECT qty::text FROM inventories WHERE product_id = ${BigInt(target.id)}) AS q
      FROM inventory_records WHERE product_id = ${BigInt(target.id)}`;
    await prisma.$transaction(async (tx) => {
      await inventory.changeStockBatch(tx, [
        { productId: target.id, changeQty: '1.00', bizType: INVENTORY_BIZ_TYPES.STOCKTAKE, remark: TAG },
        { productId: target.id, changeQty: '2.00', bizType: INVENTORY_BIZ_TYPES.STOCKTAKE, remark: TAG },
        { productId: target.id, changeQty: '-0.50', bizType: INVENTORY_BIZ_TYPES.STOCKTAKE, remark: TAG },
      ]);
    });
    const afterMerge = await db.$queryRaw<Array<{ n: number; change: string; q: string }>>`
      SELECT (SELECT count(*)::int FROM inventory_records WHERE product_id = ${BigInt(target.id)}) AS n,
             (SELECT change_qty::text FROM inventory_records WHERE product_id = ${BigInt(target.id)} ORDER BY id DESC LIMIT 1) AS change,
             (SELECT qty::text FROM inventories WHERE product_id = ${BigInt(target.id)}) AS q`;
    const addedMerge = afterMerge[0]!.n - beforeMerge[0]!.n;
    if (addedMerge !== 1) fail(`同商品 3 笔变更写了 ${addedMerge} 条流水（期望合并成 1 条）`);
    if (afterMerge[0]!.change !== '2.50') {
      fail(`合并后流水净额 ${afterMerge[0]!.change}（期望 2.50 = 1.00+2.00-0.50）`);
    }
    const expectQty = (Number(beforeMerge[0]!.q) + 2.5).toFixed(2);
    if (afterMerge[0]!.q !== expectQty) fail(`合并后库存 ${afterMerge[0]!.q}（期望 ${expectQty}）`);
    console.log('  ok  同商品 3 笔 → 1 条净额流水 2.50，库存同步 +2.50');


    const negTarget = products[3]!;
    await prisma.$transaction(async (tx) => {
      await inventory.changeStockBatch(tx, [
        {
          productId: negTarget.id,
          changeQty: '-500.00',
          bizType: INVENTORY_BIZ_TYPES.STOCKTAKE,
          remark: TAG,
        },
      ]);
    });
    const negRow = await db.$queryRaw<Array<{ q: string; a: string }>>`
      SELECT qty::text AS q,
             (SELECT after_qty::text FROM inventory_records WHERE product_id = ${BigInt(negTarget.id)} ORDER BY id DESC LIMIT 1) AS a
      FROM inventories WHERE product_id = ${BigInt(negTarget.id)}`;
    if (!negRow[0]!.q.startsWith('-')) fail(`负库存被拦截或归零：qty=${negRow[0]!.q}`);
    if (negRow[0]!.a !== negRow[0]!.q) fail(`负库存流水 after_qty=${negRow[0]!.a} ≠ qty=${negRow[0]!.q}`);
    console.log(`  ok  负库存照记：qty=${negRow[0]!.q}（不拦截、不归零，流水同值）`);






    const smallInputs = products.slice(0, SMALL_COUNT).map((p) => ({
      productId: p.id,
      changeQty: '0.10',
      bizType: INVENTORY_BIZ_TYPES.STOCKTAKE,
      remark: TAG,
    }));
    const tSmall = performance.now();
    await prisma.$transaction(async (tx) => {
      await inventory.changeStockBatch(tx, smallInputs);
    });
    const smallMs = performance.now() - tSmall;
    const extraRows = ROW_COUNT - SMALL_COUNT;
    const marginalMs = Math.max(bigMs - smallMs, 0) / extraRows;
    if (marginalMs > MARGINAL_MS_PER_ROW) {
      fail(
        `每多一行耗时 ${marginalMs.toFixed(2)}ms（100 行 ${smallMs.toFixed(0)}ms → 400 行 ${bigMs.toFixed(0)}ms）` +
          `，超过 ${MARGINAL_MS_PER_ROW}ms/行——批量退化成逐行往返了？`,
      );
    }
    console.log(
      `  ok  扩展性：100 行 ${smallMs.toFixed(0)}ms → 400 行 ${bigMs.toFixed(0)}ms` +
        `（边际 ${marginalMs.toFixed(2)}ms/行，上限 ${MARGINAL_MS_PER_ROW}ms/行；逐行实现约 9.46ms/行）`,
    );


    await purgeProbes(db);
    const left = await db.$queryRaw<Array<{ p: number; i: number; r: number }>>`
      SELECT (SELECT count(*)::int FROM products WHERE name LIKE ${`${TAG}%`}) AS p,
             (SELECT count(*)::int FROM inventories WHERE product_id IN (SELECT id FROM products WHERE name LIKE ${`${TAG}%`})) AS i,
             (SELECT count(*)::int FROM inventory_records WHERE product_id IN (SELECT id FROM products WHERE name LIKE ${`${TAG}%`})) AS r`;
    const l = left[0]!;
    if (l.p || l.i || l.r) fail(`清理不净 p=${l.p} i=${l.i} r=${l.r}`);
    console.log('  ok  探针数据已清理（商品/库存/流水 全 0）');

    console.log(
      'probe:stocktake PASS — 400 行批量提交在预算内 / A1 恒等 / 流水链无尾差 / 合并与负库存语义正确',
    );
  } finally {
    await prisma.$disconnect().catch(() => undefined);
    await db.$disconnect().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('probe:stocktake FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
