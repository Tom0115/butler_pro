/**
 * 行内改价真库探针（2026-11-04 审查 F5）：把「改价三处修复」从 mock 单测升级成真库并发护栏。
 *
 * 单测 `product.service.update.test.ts` mock 掉了 `$queryRaw`（锁读那行），所以它只能证明
 * "代码在拿到某个 from 时行为正确"，证明不了"from 真的是锁内读到的"。真库才能钉住：
 *  1. **等锁而不是读旧值**：外部事务持 `FOR UPDATE` 时，改价请求必须阻塞到对方提交，
 *     并且落库的 from 是提交后的新价（不是它一开始看到的旧价）
 *  2. **期望值 CAS**：带 expectedSalePrice 的调用在价已变时必须拒（PRODUCT_PRICE_CHANGED），
 *     且不写价格、不写历史、不涨 version——这是「撤销」不去覆盖别人新价的唯一保证
 *  3. **清空进货价留痕**：purchasePrice: null → 落库 NULL + 一条 to_price 为 NULL 的历史
 *     （用 `??` 收口的话这一行会被折成"没改"，是坑 147 的同族）
 *  4. **并发同值只记一次**：3 个请求同时把价改成同一个数，只有一人真写、只落一条历史、version +1
 *  5. **事务 options 有界**：businessTxOptions() 在无请求预算时回落到 5s/2s（不是无限等）
 *
 * 安全性：只建自己前缀 `__probe:price-lock__` 的临时商品，finally 里连历史一起删干净；
 * opLog 传桩对象（不往 operation_logs 写探针噪声），库存路径完全不碰。
 * 用法：pnpm --filter @butler/server probe:price-lock（需 dev PG 在线；连接串取 DATABASE_URL，缺省回退 server/.env）
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { ProductService } from '../src/modules/product/item/product.service.js';
import { dupKeyOf } from '../src/modules/product/item/product-duplicate.js';
import { businessTxOptions } from '../src/common/db/statement-budget.js';
import type { OperationLogService } from '../src/modules/system/operation-log.service.js';
import type { ProductInsertService } from '../src/modules/product/item/product-insert.service.js';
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

  // updatePrice 只用 prisma；opLog 传桩避免往只增的 operation_logs 写探针噪声
  const opLogStub = { log: async () => {} } as unknown as OperationLogService;
  const svc = new ProductService(
    prisma,
    new InventoryService(prisma),
    opLogStub,
    {} as unknown as ProductInsertService,
  );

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
    // 清掉上次中断遗留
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

    // ---------- 1) 外部持锁期间改价：必须等锁，且 from 取的是提交后的值 ----------
    const lockHeld = holder.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM products WHERE id = ${pid} FOR UPDATE`;
      await sleep(500);
    });
    await sleep(100); // 让 holder 先拿到行锁
    const startedAt = Date.now();
    const first = svc.updatePrice({ id: Number(pid), salePrice: '12' }, OPERATOR, '127.0.0.1');
    await sleep(50);
    const second = svc.updatePrice({ id: Number(pid), salePrice: '13' }, OPERATOR, '127.0.0.1');
    await lockHeld;
    const [r1, r2] = await Promise.all([first, second]);
    const waited = Date.now() - startedAt;
    check('改价请求确实在等行锁（不是读完旧值直接写）', waited >= 400, `${waited}ms`);
    check('两次改价都成功（返回值即提交后的新状态）', r1.salePrice === '12.00' && r2.salePrice === '13.00', `${r1.salePrice}/${r2.salePrice}`);
    const afterFirst = await price();
    check('最终价为后写者 13.00', afterFirst.sale_price === '13.00', afterFirst.sale_price);
    const h1 = await history();
    check(
      '两行历史 from 取锁内值（10.00→12.00、12.00→13.00，没有 10.00→13.00 那种丢中间态）',
      h1.length === 2 &&
        h1[0]!.from_price === '10.00' &&
        h1[0]!.to_price === '12.00' &&
        h1[1]!.from_price === '12.00' &&
        h1[1]!.to_price === '13.00',
      JSON.stringify(h1),
    );
    check('version 自增两次', afterFirst.version === 2, String(afterFirst.version));

    // ---------- 2) 期望值 CAS：价已变 → 拒，且不写库不写历史 ----------
    let bizCode = '';
    let details: unknown = null;
    try {
      await svc.updatePrice(
        { id: Number(pid), salePrice: '20', expectedSalePrice: '10.00' },
        OPERATOR,
        '127.0.0.1',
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
      (details as { salePrice?: string } | null)?.salePrice === '13.00',
      JSON.stringify(details),
    );
    check('被拒的请求不落价', afterCas.sale_price === '13.00', afterCas.sale_price);
    check('被拒的请求不写历史', (await historyCount()) === 2, String(await historyCount()));
    check('被拒的请求不涨 version', afterCas.version === 2, String(afterCas.version));

    // ---------- 3) 清空进货价：落 NULL + 一条 to_price 为 NULL 的历史 ----------
    await svc.updatePrice({ id: Number(pid), purchasePrice: '5' }, OPERATOR, '127.0.0.1');
    const rClear = await svc.updatePrice(
      { id: Number(pid), purchasePrice: null, expectedPurchasePrice: '5.00' },
      OPERATOR,
      '127.0.0.1',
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

    // ---------- 4) 无变更：不写库、不涨 version、不落历史 ----------
    const before = await price();
    const beforeCount = await historyCount();
    const noop = await svc.updatePrice({ id: Number(pid), salePrice: '13.00' }, OPERATOR, '127.0.0.1');
    const afterNoop = await price();
    check('同值改价原样返回当前价', noop.salePrice === '13.00', noop.salePrice);
    check('同值不涨 version', afterNoop.version === before.version, `${before.version}→${afterNoop.version}`);
    check('同值不落历史', (await historyCount()) === beforeCount);

    // ---------- 5) 并发改成同一个值：只一人真写、只落一条历史 ----------
    const beforeBurst = await price();
    const beforeBurstCount = await historyCount();
    await Promise.all(
      Array.from({ length: 3 }, () =>
        svc.updatePrice({ id: Number(pid), salePrice: '99' }, OPERATOR, '127.0.0.1'),
      ),
    );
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

// server 包是 CJS（无 "type": "module"），顶层 await 不被支持 → 用 promise 链收尾
main().catch((e: unknown) => {
  console.error('probe:price-lock FAIL —', e);
  process.exit(1);
});
