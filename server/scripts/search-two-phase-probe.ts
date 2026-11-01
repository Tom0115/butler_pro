/**
 * 商品搜索两阶段探针（2026-11-01）：守「精确阶段不会退化成分词」这条契约。
 *
 * 背景：search_text 从"分词后的词袋"扩成三形态（raw 保符号 / compact 连写 / words 分词）。
 * 读侧先精确（整段 LIKE raw|compact，不拆符号）→ 零命中才回退到旧的分词 AND。
 * 这条探针必须在真库上跑，因为要断言的正是"哪些行不该被命中"：
 *   搜 `k1`   必须命中 K-1 型开关（compact 形态的收益）
 *   搜 `k-1`  必须**不**命中 K2-1 / SKU-1（精确阶段不拆词）
 *   搜 `可乐【大瓶】` 命中 `可乐（大瓶）`（符号变体靠 compact）
 *   搜 `K-1`  第一条必须是 K-1 型开关（编码档位排序）
 *
 * 走真实服务方法（ProductQueryService.list），不复制 SQL——复制就会与实现漂移。
 * 自建自删，退出前保证库里回到基线。
 *
 * 用法：pnpm --filter @butler/server probe:search
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { buildSearchText } from '../src/common/utils/search-text.js';
import { ProductQueryService } from '../src/modules/product/item/product-query.service.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

function fail(msg: string): never {
  console.error(`probe:search FAIL — ${msg}`);
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const svc = new ProductQueryService(prisma as unknown as PrismaService);
// 探针不需要真实权限位：断言只看商品命中集合
const OPERATOR = { userId: 1, username: 'probe', roleName: 'admin', permissions: [] } as never;
const PREFIX = '__probe_search_';

type Row = { id: number; name: string; code: string };

async function search(keywords: string): Promise<Row[]> {
  const res = await svc.list({ keywords, page: 1, pageSize: 50 } as never, OPERATOR);
  return res.list.map((r) => ({ id: r.id, name: r.name, code: r.code }));
}

async function main(): Promise<void> {
  const unit = await prisma.unit.findFirst({ select: { id: true } });
  if (!unit) fail('库里没有单位，无法建临时商品');

  const fixtures = [
    { name: 'K-1型开关', code: '__probe_search_k1' },
    { name: 'K2-1插座', code: '__probe_search_k21' },
    { name: 'SKU-1线', code: '__probe_search_sku1' },
    { name: '可乐（大瓶）', code: '__probe_search_cola' },
    { name: '！！！1w', code: '__probe_search_bang' },
  ];

  const created: bigint[] = [];
  try {
    for (const f of fixtures) {
      const row = await prisma.product.create({
        data: {
          code: f.code,
          name: f.name,
          searchText: buildSearchText({ name: f.name, code: f.code }),
          unitId: unit.id,
          salePrice: '1.00',
        },
        select: { id: true },
      });
      created.push(row.id);
    }

    const k1 = await search(`${PREFIX}k1`);
    if (!k1.some((r) => r.name === 'K-1型开关')) {
      fail(`搜 "${PREFIX}k1" 没命中 K-1型开关（compact 形态失效？命中 ${k1.length} 行）`);
    }

    const dash = await search(`${PREFIX}k-1`);
    const badHits = dash.filter((r) => r.name === 'K2-1插座' || r.name === 'SKU-1线');
    if (badHits.length > 0) {
      fail(`搜 "${PREFIX}k-1" 命中了 ${badHits.map((r) => r.name).join('/')}（精确阶段退化成了分词）`);
    }
    if (!dash.some((r) => r.name === 'K-1型开关')) {
      fail(`搜 "${PREFIX}k-1" 没命中 K-1型开关`);
    }

    const bracket = await search('可乐【大瓶】');
    if (!bracket.some((r) => r.name === '可乐（大瓶）')) {
      fail('搜 "可乐【大瓶】" 没命中 "可乐（大瓶）"（符号变体应靠 compact 兜住）');
    }

    const loose = await search('大瓶');
    if (!loose.some((r) => r.name === '可乐（大瓶）')) {
      fail('搜 "大瓶" 没命中 "可乐（大瓶）"（回退阶段失效？）');
    }

    const exactFirst = await search(`${PREFIX}k-1`);
    if (exactFirst[0]?.name !== 'K-1型开关') {
      fail(`搜 "${PREFIX}k-1" 第一条是 ${exactFirst[0]?.name ?? '（空）'}，期望 K-1型开关（编码档位未生效）`);
    }

    // 纯符号关键词（分词为空 → 排序的 position/次数退化成常量）。2026-11-01 现场 500：
    // 裸整数字面量进 ORDER BY 被 PG 当 ordinal，报 42P10。断言"不抛异常且能命中"。
    const bang = await search('！');
    if (!bang.some((r) => r.name === '！！！1w')) {
      fail(`搜 "！" 没命中 "！！！1w"（命中 ${bang.length} 行；纯符号关键词走的是 raw 形态）`);
    }
    const asciiBang = await search('!!!');
    if (!asciiBang.some((r) => r.name === '！！！1w')) {
      fail(`搜 "!!!" 没命中 "！！！1w"（命中 ${asciiBang.length} 行）`);
    }

    console.log('probe:search PASS — 三形态索引 + 两阶段检索 7 项断言全部成立（含纯符号关键词不 500）');
  } finally {
    if (created.length > 0) {
      await prisma.product.deleteMany({ where: { id: { in: created } } });
      const left = await prisma.product.count({ where: { code: { startsWith: PREFIX } } });
      if (left > 0) fail(`清理不干净，残留 ${left} 条临时商品`);
    }
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error('probe:search FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
