import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient, Prisma } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { dupKeyOf } from '../src/modules/product/item/product-write.js';
import { normalizeForDup } from '@butler/api-contracts';
import { lockProductsForEdit } from '../src/modules/product/item/product-lock.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) throw new Error('DATABASE_URL 未配置');
  return url;
}

const TAG = '__probe:deadlock__';
const fail = (msg: string): never => {
  console.error(`probe:deadlock FAIL — ${msg}`);
  process.exit(1);
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isDeadlock(e: unknown): boolean {
  const err = e as { code?: string; message?: string; meta?: { code?: string } };
  if (err?.code === 'P2034') return true;
  if (err?.meta?.code === '40P01') return true;
  const text = `${err?.message ?? ''}`.toLowerCase();
  return text.includes('deadlock') || text.includes('40p01');
}

async function deleteProductSide(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  id: bigint,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${id} FOR UPDATE`;
  await tx.$queryRaw`SELECT product_id FROM inventories WHERE product_id = ${id} FOR UPDATE`;
  await inventory.purgeZeroStockRows(tx, [id]);
  await tx.product.deleteMany({ where: { id } });
}

async function purgeProbes(db: PrismaClient) {
  const rows = await db.$queryRaw<Array<{ id: bigint }>>`
    SELECT id FROM products WHERE name LIKE ${`${TAG}%`}`;
  for (const r of rows) {
    await db.$executeRaw`DELETE FROM inventory_records WHERE product_id = ${r.id}`;
    await db.$executeRaw`DELETE FROM inventories WHERE product_id = ${r.id}`;
    await db.$executeRaw`DELETE FROM products WHERE id = ${r.id}`;
  }
}

async function main() {
  const connectionString = resolveConnectionString();
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const holderConn = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const inventory = new InventoryService(db as unknown as PrismaService);

  try {
    await purgeProbes(db);

    const unit = await db.unit.findFirst({ select: { id: true } });
    if (!unit) return fail('没有可用单位，无法建测试商品');
    const product = await db.product.create({
      data: {
        code: `${TAG}-${Date.now()}`.slice(0, 32),
        name: TAG,
        unitId: unit.id,
        salePrice: '1.00',
        status: 'enabled',
        searchText: 'probe deadlock',
        nameNorm: normalizeForDup(TAG),
        dupKey: dupKeyOf(TAG, null, null),
      },
      select: { id: true },
    });
    const pid = product.id;
    await db.$executeRaw`
      INSERT INTO inventories (product_id, qty, updated_at) VALUES (${pid}, 0, now())
      ON CONFLICT (product_id) DO NOTHING`;

    let holderReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      holderReady = resolve;
    });

    const holderJob = holderConn.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${pid} FOR KEY SHARE`;
        holderReady();
        await sleep(600);
        await tx.$queryRaw`SELECT product_id FROM inventories WHERE product_id = ${pid} FOR UPDATE`;
      },
      { maxWait: 5_000, timeout: 15_000 },
    );

    await ready;
    await sleep(80);

    const deleterJob = db.$transaction(
      async (tx) => deleteProductSide(tx, inventory, pid),
      { maxWait: 5_000, timeout: 15_000 },
    );

    const settled = await Promise.allSettled([holderJob, deleterJob]);
    const deadlocks = settled.filter(
      (s): s is PromiseRejectedResult => s.status === 'rejected' && isDeadlock(s.reason),
    );
    const otherErrors = settled.filter(
      (s): s is PromiseRejectedResult => s.status === 'rejected' && !isDeadlock(s.reason),
    );

    if (otherErrors.length > 0) {
      fail(
        `出现非死锁错误：${otherErrors
          .map((r) => (r.reason as { code?: string; message?: string })?.code ?? String(r.reason))
          .join(', ')}`,
      );
    }
    if (deadlocks.length > 0) {
      fail(
        `复现死锁 40P01（删除侧与开单侧 FK KEY SHARE 互相等待）。旧锁序在此必挂，修复后应通过`,
      );
    }

    const left = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM products WHERE id = ${pid}`;
    if (left[0]!.n !== 0) fail('未发生死锁但商品未被删除，锁序未生效');

    const editProduct = await db.product.create({
      data: {
        code: `${TAG}-EDIT-${Date.now()}`.slice(0, 32),
        name: `${TAG}-EDIT`,
        unitId: unit.id,
        salePrice: '1.00',
        status: 'enabled',
        searchText: 'probe edit',
        nameNorm: normalizeForDup(`${TAG}-EDIT`),
        dupKey: dupKeyOf(`${TAG}-EDIT`, null, null),
      },
      select: { id: true },
    });
    const pid2 = editProduct.id;
    await db.$executeRaw`
      INSERT INTO inventories (product_id, qty, updated_at) VALUES (${pid2}, 0, now())
      ON CONFLICT (product_id) DO NOTHING`;

    let editReady!: () => void;
    const editReadyP = new Promise<void>((resolve) => {
      editReady = resolve;
    });

    const editJob = holderConn.$transaction(
      async (tx) => {
        await lockProductsForEdit(tx, [pid2]);
        editReady();
        await sleep(600);
        await tx.$queryRaw`SELECT product_id FROM inventories WHERE product_id = ${pid2} FOR UPDATE`;
      },
      { maxWait: 5_000, timeout: 15_000 },
    );

    await editReadyP;
    await sleep(80);

    const deleteEditJob = db.$transaction(
      async (tx) => deleteProductSide(tx, inventory, pid2),
      { maxWait: 5_000, timeout: 15_000 },
    );

    const settledEdit = await Promise.allSettled([editJob, deleteEditJob]);
    const deadlocksEdit = settledEdit.filter(
      (s): s is PromiseRejectedResult => s.status === 'rejected' && isDeadlock(s.reason),
    );
    const otherErrorsEdit = settledEdit.filter(
      (s): s is PromiseRejectedResult => s.status === 'rejected' && !isDeadlock(s.reason),
    );
    if (otherErrorsEdit.length > 0) {
      fail(
        `编辑/删除并发出现非死锁错误：${otherErrorsEdit
          .map((r) => (r.reason as { code?: string; message?: string })?.code ?? String(r.reason))
          .join(', ')}`,
      );
    }
    if (deadlocksEdit.length > 0) {
      fail('复现死锁 40P01（编辑预锁商品行 vs 删除）');
    }
    const leftEdit = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM products WHERE id = ${pid2}`;
    if (leftEdit[0]!.n !== 0) fail('编辑/删除并发后商品未被删除，锁序未生效');

    await purgeProbes(db);
    console.log('  ok  删除(先锁商品行)与开单(先 KEY SHARE 再锁库存)并发：无 40P01，删除顺利完成');
    console.log('  ok  编辑(先预锁商品行 NO KEY UPDATE)与删除(先锁商品行 FOR UPDATE)并发：无 40P01');
    console.log('probe:deadlock PASS — 商品/库存锁序不再成环');
  } finally {
    await Promise.all([db, holderConn].map((c) => c.$disconnect().catch(() => undefined)));
  }
}

main().catch((err) => {
  console.error('probe:deadlock FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
