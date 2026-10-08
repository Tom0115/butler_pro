// 一次性存量回填：销售明细行 search_text（2026-10-08 行级聚合搜索上线配套）。
// 迁移只加列与索引（拼音形态需 JS 计算），历史行由此脚本幂等重算——可重复执行，
// 已是新值的行 update 同值无害。新行由 sale.service buildLines 写入，不经此脚本。
// 运行：cd server && pnpm exec tsx scripts/backfill-item-search-text.ts
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { buildItemSearchText, splitAliasText } from '../src/common/utils/search-text.js';

const BATCH = 1000;

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

async function main(): Promise<void> {
  const t0 = Date.now();
  let cursor: bigint | 0n = 0n;
  let total = 0;
  for (;;) {
    // 标准行连档案取当前值兜底（历史空快照回退档案——与旧检索口径一致；别名/单位取
    // 当前档案，品牌/码/规格/名优先行快照的"当时值"）
    const items = await prisma.salesOrderItem.findMany({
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
          select: { name: true, code: true, spec: true, aliases: true, brand: { select: { name: true } }, unit: { select: { name: true } } },
        },
      },
    });
    if (items.length === 0) break;
    cursor = items[items.length - 1].id;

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
        return prisma.salesOrderItem.update({ where: { id: i.id }, data: { searchText } });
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
