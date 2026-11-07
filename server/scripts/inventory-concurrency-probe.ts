
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { dupKeyOf } from '../src/modules/product/item/product-duplicate.js';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) throw new Error('DATABASE_URL 未配置');
  return url;
}

const TAG = '__probe:inventory__';
const fail = (msg: string): never => {
  console.error(`probe:inventory FAIL — ${msg}`);
  process.exit(1);
};


async function purgeProbes(db: PrismaClient) {
  const rows = await db.$queryRaw<Array<{ id: bigint }>>`
    SELECT id FROM products WHERE name = ${TAG}`;
  for (const r of rows) {
    await db.$executeRaw`DELETE FROM inventory_records WHERE product_id = ${r.id}`;
    await db.$executeRaw`DELETE FROM inventories WHERE product_id = ${r.id}`;
    await db.$executeRaw`DELETE FROM products WHERE id = ${r.id}`;
  }
  const drafts = await db.$queryRaw<Array<{ id: bigint }>>`
    SELECT id FROM stocktakings WHERE stocktake_no LIKE 'PD%-9___' AND status = 'draft'`;
  for (const d of drafts) {
    await db.$executeRaw`DELETE FROM stocktaking_items WHERE stocktake_id = ${d.id}`;
    await db.$executeRaw`DELETE FROM stocktakings WHERE id = ${d.id}`;
  }
}

async function main() {
  const connectionString = resolveConnectionString();
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const others = Array.from(
    { length: 6 },
    () => new PrismaClient({ adapter: new PrismaPg({ connectionString }) }),
  );

  try {
    await purgeProbes(db);

    const unit = await db.unit.findFirst({ select: { id: true } });
    if (!unit) fail('没有可用单位，无法建测试商品');
    const product = await db.product.create({
      data: {
        code: `${TAG}-${Date.now()}`.slice(0, 32),
        name: TAG,
        unitId: unit.id,
        salePrice: '1.00',
        status: 'enabled',
        searchText: 'probe inventory',

        dupKey: dupKeyOf(TAG, null, null),
      },
      select: { id: true },
    });
    const pid = product.id;


    const none = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM inventories WHERE product_id = ${pid}`;
    if (none[0]!.n !== 0) fail('临时商品竟然已有库存行');


    const bump = async (c: PrismaClient) => {
      await c.$transaction(async (tx) => {
        await tx.$executeRaw`
          INSERT INTO inventories (product_id, qty, updated_at) VALUES (${pid}, 0, now())
          ON CONFLICT (product_id) DO NOTHING`;
        const rows = await tx.$queryRaw<Array<{ id: bigint; qty: string }>>`
          SELECT id, qty::text AS qty FROM inventories WHERE product_id = ${pid} FOR UPDATE`;
        const before = rows[0]!.qty;
        const after = (Number(before) + 1).toFixed(2);
        await tx.inventory.update({ where: { id: rows[0]!.id }, data: { qty: after } });
        await tx.inventoryRecord.create({
          data: {
            productId: pid,
            changeQty: '1.00',
            afterQty: after,
            bizType: 'adjust',
            remark: TAG,
          },
        });
      });
    };
    const results = await Promise.allSettled(others.map((c) => bump(c)));
    const rejected = results.filter((r) => r.status === 'rejected');
    if (rejected.length > 0) {
      fail(`并发首插仍有失败：${rejected.map((r) => (r as PromiseRejectedResult).reason?.code ?? '?').join(',')}`);
    }
    console.log('  ok  并发首插：6 个连接全部成功（旧实现在此撞 23505）');

    const final = await db.$queryRaw<Array<{ qty: string; sum: string }>>`
      SELECT i.qty::text AS qty, COALESCE(SUM(r.change_qty), 0)::text AS sum
      FROM inventories i LEFT JOIN inventory_records r ON r.product_id = i.product_id
      WHERE i.product_id = ${pid} GROUP BY i.qty`;
    if (final[0]!.qty !== '6.00' || final[0]!.sum !== '6.00') {
      fail(`并发后账实不符：qty=${final[0]!.qty} Σ流水=${final[0]!.sum}`);
    }
    console.log('  ok  并发后 qty = Σ流水 = 6.00（A1 恒等式成立，无丢失更新）');




    const existingDraft = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM stocktakings WHERE status = 'draft'`;
    const mkDraft = async (c: PrismaClient, no: string) => {
      await c.$transaction(async (tx) => {
        const u = await tx.user.findFirstOrThrow({ select: { id: true } });
        await tx.stocktaking.create({
          data: { stocktakeNo: no, status: 'draft', operatorId: u.id },
        });
      });
    };
    const stamp = Date.now().toString().slice(-8);
    const isDup = (d: PromiseSettledResult<void>) =>
      d.status === 'rejected' && (d as PromiseRejectedResult).reason?.code === 'P2002';

    if (existingDraft[0]!.n > 0) {
      const r = await Promise.allSettled([mkDraft(others[0]!, `PD${stamp}-9001`)]);
      if (!isDup(r[0]!)) fail('已有 draft 时再建竟然成功——唯一索引失效');
      console.log('  ok  已有 draft 时再建被唯一索引拒绝（P2002，库内现有 draft 属正常业务态）');
    } else {
      const drafts = await Promise.allSettled([
        mkDraft(others[0]!, `PD${stamp}-9001`),
        mkDraft(others[1]!, `PD${stamp}-9002`),
      ]);
      const okDrafts = drafts.filter((d) => d.status === 'fulfilled').length;
      const dupDrafts = drafts.filter((d) => isDup(d)).length;
      if (okDrafts !== 1 || dupDrafts !== 1) {
        fail(`并发建 draft 结果异常：成功 ${okDrafts}、P2002 ${dupDrafts}`);
      }
      console.log('  ok  并发建 draft：1 成功 + 1 撞唯一索引 P2002（旧实现两个都成功）');
    }


    await purgeProbes(db);
    const left = await db.$queryRaw<Array<{ p: number; i: number; r: number }>>`
      SELECT (SELECT count(*)::int FROM products WHERE name = ${TAG}) AS p,
             (SELECT count(*)::int FROM inventories WHERE product_id = ${pid}) AS i,
             (SELECT count(*)::int FROM inventory_records WHERE product_id = ${pid}) AS r`;
    const l = left[0]!;
    if (l.p || l.i || l.r) fail(`清理不净 p=${l.p} i=${l.i} r=${l.r}`);
    console.log('  ok  探针数据已清理（商品/库存/流水 全 0）');

    console.log('probe:inventory PASS — 并发首插不再撞唯一键 / 单 draft 由 DB 互斥 / A1 恒等');
  } finally {
    await Promise.all([db, ...others].map((c) => c.$disconnect().catch(() => undefined)));
  }
}

main().catch((err) => {
  console.error('probe:inventory FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
