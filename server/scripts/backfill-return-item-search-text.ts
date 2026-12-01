
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { buildItemSearchText, splitAliasText } from '../src/modules/sale/item-search-text.js';

const BATCH = 1000;

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

async function main(): Promise<void> {
  const t0 = Date.now();
  let cursor: bigint = 0n;
  let total = 0;
  let updated = 0;
  let skipped = 0;
  for (;;) {

    const items = await prisma.saleReturnItem.findMany({
      where: { id: { gt: cursor } },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: {
        id: true,
        searchText: true,
        productId: true,
        productName: true,
        unitName: true,
        spec: true,
        brandName: true,
        productCode: true,
        product: {
          select: {
            name: true,
            code: true,
            spec: true,
            aliases: true,
            brand: { select: { name: true } },
            unit: { select: { name: true } },
          },
        },
      },
    });
    if (items.length === 0) break;
    cursor = items[items.length - 1]!.id;

    const pending: Array<{ id: bigint; searchText: string; previous: string }> = [];
    for (const i of items) {
      const p = i.product;
      const searchText = p
        ? buildItemSearchText({
            name: i.productName ?? p.name,
            code: i.productCode ?? p.code,
            spec: i.spec ?? p.spec,
            brandName: i.brandName ?? p.brand?.name ?? null,
            aliases: splitAliasText(p.aliases),
          })
        : buildItemSearchText({ name: i.productName ?? '', spec: i.spec });
      if (searchText === i.searchText) continue;
      pending.push({ id: i.id, searchText, previous: i.searchText });
    }
    if (pending.length > 0) {
      const results = await prisma.$transaction(
        pending.map((row) =>
          prisma.saleReturnItem.updateMany({
            where: { id: row.id, searchText: row.previous },
            data: { searchText: row.searchText },
          }),
        ),
        { timeout: 60_000 },
      );
      for (const r of results) {
        if (r.count === 1) updated += 1;
        else skipped += 1;
      }
    }
    total += items.length;
    console.log(`backfilled ${total} rows (updated ${updated}, skipped ${skipped})...`);
  }
  console.log(
    `done: ${total} rows in ${Date.now() - t0}ms, updated ${updated}, skipped ${skipped}（读取后被并发改过或已删除，可重跑）`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
