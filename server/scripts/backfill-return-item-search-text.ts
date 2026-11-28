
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
  for (;;) {

    const items = await prisma.saleReturnItem.findMany({
      where: { id: { gt: cursor } },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: {
        id: true,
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

    await prisma.$transaction(
      items.map((i) => {
        const p = i.product;
        const searchText = p
          ? buildItemSearchText({
              name: i.productName ?? p.name,
              code: i.productCode ?? p.code,
              spec: i.spec ?? p.spec,
              brandName: i.brandName ?? p.brand?.name ?? null,
              aliases: splitAliasText(p.aliases),
              unit: i.unitName ?? p.unit?.name ?? null,
            })
          : buildItemSearchText({ name: i.productName ?? '', spec: i.spec, unit: i.unitName });
        return prisma.saleReturnItem.update({ where: { id: i.id }, data: { searchText } });
      }),
      { timeout: 60_000 },
    );
    total += items.length;
    console.log(`backfilled ${total} rows...`);
  }
  console.log(`done: ${total} rows in ${Date.now() - t0}ms`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
