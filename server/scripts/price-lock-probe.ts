
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { ProductService } from '../src/modules/product/item/product.service.js';
import { dupKeyOf } from '../src/modules/product/item/product-shared.js';
import { businessTxOptions } from '../src/common/db/statement-budget.js';
import type { OperationLogService } from '../src/modules/system/operation-log.service.js';
import type { JwtUserPayload } from '../src/auth/auth.decorators.js';

const TAG = '__probe:price-lock__';
const OPERATOR: JwtUserPayload = { sub: '1', username: 'probe', name: '探针', tokenVersion: 0 };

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
    console.error(`probe:price-lock FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const connectionString = resolveConnectionString();
  const prisma = new PrismaService(connectionString);
  const holder = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  const opLogStub = { log: async () => {} } as unknown as OperationLogService;
  const svc = new ProductService(prisma, new InventoryService(prisma), opLogStub);

  let pid: bigint | null = null;

  const price = async () => {
    const rows = await prisma.$queryRaw<
      Array<{ sale_price: string; purchase_price: string | null; version: number }>
    >`SELECT sale_price::text AS sale_price, purchase_price::text AS purchase_price, version
        FROM products WHERE id = ${pid!}`;
    return rows[0]!;
  };
  const history = async () =>
    prisma.$queryRaw<
      Array<{ target: string; from_price: string | null; to_price: string | null }>
    >`SELECT target::text AS target, from_price::text AS from_price, to_price::text AS to_price
        FROM product_price_history WHERE product_id = ${pid!} ORDER BY id ASC`;
  const historyCount = async () => (await history()).length;

  try {

    const stale = await prisma.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM products WHERE name = ${TAG}`;
    for (const s of stale) await prisma.$executeRaw`DELETE FROM products WHERE id = ${s.id}`;

    const unit = await prisma.unit.findFirst({ select: { id: true } });
    if (!unit) throw new Error('没有可用单位，无法建测试商品');
    const created = await prisma.product.create({
      data: {
        code: `${TAG}${Date.now()}`.slice(0, 32),
        name: TAG,
        unitId: unit.id,
        salePrice: '10.00',
        purchasePrice: null,
        status: 'enabled',
        searchText: 'probe price lock',
        dupKey: dupKeyOf(TAG, null, null),
      },
      select: { id: true },
    });
    pid = created.id;
    check('事务 options 无预算时回落到默认 5s/2s', (() => {
      const o = businessTxOptions();
      return o.timeout === 5_000 && o.maxWait === 2_000;
    })());

    const lockHeld = holder.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM products WHERE id = ${pid} FOR UPDATE`;
      await sleep(500);
    });
    await sleep(100);
    const startedAt = Date.now();
    const first = svc.updatePrice(
      { id: Number(pid), salePrice: '12', expectedSalePrice: '10.00' },
      OPERATOR,
    );
    await sleep(50);
    const second = svc.updatePrice(
      { id: Number(pid), salePrice: '13', expectedSalePrice: '10.00' },
      OPERATOR,
    );
    await lockHeld;
    const [r1, r2] = await Promise.allSettled([first, second]);
    const waited = Date.now() - startedAt;
    check('改价请求确实在等行锁（不是读完旧值直接写）', waited >= 400, `${waited}ms`);
    const fulfilled = [r1, r2].filter(
      (r): r is PromiseFulfilledResult<{ salePrice: string }> => r.status === 'fulfilled',
    );
    const rejected = [r1, r2].filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    check('并发同 expected：恰好 1 个成功', fulfilled.length === 1, `成功 ${fulfilled.length} 个`);
    check(
      '另一个是 PRICE_CHANGED（不再后写者胜）',
      rejected.length === 1 &&
        (rejected[0]!.reason as { bizCode?: string }).bizCode === 'PRODUCT_PRICE_CHANGED',
      rejected.map((r) => (r.reason as { bizCode?: string }).bizCode).join(','),
    );
    const afterFirst = await price();
    const currentSale = afterFirst.sale_price;
    const winnerSale = fulfilled[0]!.value.salePrice;
    check(
      '最终价等于成功者写入值（不是最后提交的 13）',
      currentSale === winnerSale && (winnerSale === '12.00' || winnerSale === '13.00'),
      `${currentSale} / ${winnerSale}`,
    );
    const h1 = await history();
    check(
      '并发只落一条历史，from 是锁内旧值 10.00',
      h1.length === 1 && h1[0]!.from_price === '10.00' && h1[0]!.to_price === currentSale,
      JSON.stringify(h1),
    );
    check('version 只前进 1', afterFirst.version === 1, String(afterFirst.version));

    let bizCode = '';
    let details: unknown = null;
    try {
      await svc.updatePrice(
        { id: Number(pid), salePrice: '20', expectedSalePrice: '10.00' },
        OPERATOR,
      );
    } catch (e) {
      const err = e as { bizCode?: string; bizDetails?: unknown };
      bizCode = err.bizCode ?? '';
      details = err.bizDetails ?? null;
    }
    const afterCas = await price();
    check('期望价不符时回 PRODUCT_PRICE_CHANGED', bizCode === 'PRODUCT_PRICE_CHANGED', bizCode);
    check(
      'details 带出当前价（前端据此刷新而不是盲目重试）',
      (details as { salePrice?: string } | null)?.salePrice === currentSale,
      JSON.stringify(details),
    );
    check('被拒的请求不落价', afterCas.sale_price === currentSale, afterCas.sale_price);
    check('被拒的请求不写历史', (await historyCount()) === 1, String(await historyCount()));
    check('被拒的请求不涨 version', afterCas.version === 1, String(afterCas.version));

    await svc.updatePrice(
      { id: Number(pid), purchasePrice: '5', expectedPurchasePrice: null },
      OPERATOR,
    );
    const rClear = await svc.updatePrice(
      { id: Number(pid), purchasePrice: null, expectedPurchasePrice: '5.00' },
      OPERATOR,
    );
    const afterClear = await price();
    check('清空后 purchase_price 为 NULL', afterClear.purchase_price == null);
    check('清空回 dto 里也是 null', rClear.purchasePrice == null);
    const hClear = await history();
    const clearRow = hClear[hClear.length - 1]!;
    check(
      '清空留下 to_price 为 NULL 的历史（`??` 收口会把它折掉，坑 147）',
      clearRow.target === 'purchase' && clearRow.from_price === '5.00' && clearRow.to_price == null,
      JSON.stringify(clearRow),
    );

    const before = await price();
    const beforeCount = await historyCount();
    const noop = await svc.updatePrice(
      { id: Number(pid), salePrice: currentSale, expectedSalePrice: currentSale },
      OPERATOR,
    );
    const afterNoop = await price();
    check('同值改价原样返回当前价', noop.salePrice === currentSale, noop.salePrice);
    check('同值不涨 version', afterNoop.version === before.version, `${before.version}→${afterNoop.version}`);
    check('同值不落历史', (await historyCount()) === beforeCount);

    const beforeBurst = await price();
    const beforeBurstCount = await historyCount();
    const burst = await Promise.allSettled(
      Array.from({ length: 3 }, () =>
        svc.updatePrice(
          { id: Number(pid), salePrice: '99', expectedSalePrice: currentSale },
          OPERATOR,
        ),
      ),
    );
    const burstOk = burst.filter((r) => r.status === 'fulfilled').length;
    check('并发同值只成一次', burstOk === 1, `成功 ${burstOk} 个`);
    const afterBurst = await price();
    check('并发同值最终价 99.00', afterBurst.sale_price === '99.00', afterBurst.sale_price);
    check(
      '并发同值只涨一次 version',
      afterBurst.version === beforeBurst.version + 1,
      `${beforeBurst.version}→${afterBurst.version}`,
    );
    check(
      '并发同值只落一条历史',
      (await historyCount()) === beforeBurstCount + 1,
      `${beforeBurstCount}→${await historyCount()}`,
    );
  } finally {
    if (pid != null) {
      await prisma.$executeRaw`DELETE FROM product_price_history WHERE product_id = ${pid}`;
      await prisma.$executeRaw`DELETE FROM products WHERE id = ${pid}`;
    }
    await holder.$disconnect();
    await prisma.$disconnect();
  }
  console.log('probe:price-lock PASS');
}

main().catch((e: unknown) => {
  console.error('probe:price-lock FAIL —', e);
  process.exit(1);
});
