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
import { dupKeyOf } from '../src/modules/product/item/product-duplicate.js';
import { ProductQueryService } from '../src/modules/product/item/product-query.service.js';
import { InventoryService } from '../src/modules/inventory/stock/inventory.service.js';
import { CustomerService } from '../src/modules/customer/customer.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { FundLedgerService } from '../src/modules/fund/fund-ledger.service.js';
import { SaleQueryService } from '../src/modules/sale/order/sale-query.service.js';
import { SaleReturnQueryService } from '../src/modules/sale/return/sale-return-query.service.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

// 抛而不是 process.exit：断言失败必须穿过 finally 先清理临时数据，否则残留会污染下一次运行
// （2026-11-01 实际踩到：首轮失败留下 fixtures，第二轮直接撞 products_code_key）。
function fail(msg: string): never {
  throw new Error(msg);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const svc = new ProductQueryService(prisma as unknown as PrismaService);
// 探针不需要真实权限位：断言只看商品命中集合
// JwtUserPayload 的 id 在 `sub`（字符串）上：客户建档要写操作日志，BigInt(operator.sub) 缺了会抛
// `Cannot convert undefined to a BigInt`（2026-11-01 实际踩到）。
const OPERATOR = { sub: '1', userId: 1, username: 'probe', roleName: 'admin', permissions: [] } as never;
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
  // 客户在 try 内建、finally 里也必须删：断言一失败就走 finally，漏删会让下一次运行撞
  // customers_name_key（2026-11-01 实际踩到）。
  const custIds: bigint[] = [];
  try {
    for (const f of fixtures) {
      const row = await prisma.product.create({
        data: {
          code: f.code,
          name: f.name,
          searchText: buildSearchText({ name: f.name, code: f.code }),
          // 派生键（坑 149 起 NOT NULL + 唯一）：探针直接写 products 也要给齐
          dupKey: dupKeyOf(f.name, null, null),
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
    // 命中不到任何东西的纯符号词：分词为空，**不能**因为"没有词"就放行全表
    // （2026-11-01 统一口径：精确阶段已是最终答案，零命中就是零命中）。
    const nothing = await search('@@@');
    if (nothing.length !== 0) {
      fail(`搜 "@@@" 返回 ${nothing.length} 行，期望 0（纯符号零命中不该退化成不过滤）`);
    }
    const asciiBang = await search('!!!');
    if (!asciiBang.some((r) => r.name === '！！！1w')) {
      fail(`搜 "!!!" 没命中 "！！！1w"（命中 ${asciiBang.length} 行）`);
    }

    // 五处列表统一口径（2026-11-01）：库存/销售/退货/客户与商品同一套两阶段。
    // 守的是"精确阶段不许退化成按空格分词"——退了就把 `k-1` 拆成 k 和 1 去撞任意商品。
    const stock = await new InventoryService(prisma as unknown as PrismaService).stockList({
      keyword: `${PREFIX}k-1`,
      page: 1,
      pageSize: 20,
    } as never);
    const stockNames = stock.list.map((r) => r.productName);
    if (!stockNames.includes('K-1型开关')) {
      fail(`库存列表搜 "${PREFIX}k-1" 没命中 K-1型开关（命中 ${stockNames.length} 行）`);
    }
    if (stockNames.includes('K2-1插座')) {
      fail('库存列表搜 "…k-1" 命中了 K2-1插座（精确阶段退化成了分词）');
    }

    const customerSvc = new CustomerService(
      prisma as unknown as PrismaService,
      new OperationLogService(prisma as unknown as PrismaService),
      new FundLedgerService(prisma as unknown as PrismaService),
    );
    const custNames = [`${PREFIX}cust-k-1`, `${PREFIX}cust-k2-1`];
    for (const name of custNames) {
      const row = await customerSvc.create({ name } as never, OPERATOR, '127.0.0.1');
      custIds.push(BigInt(row.id));
    }
    const custHits = await customerSvc.list({ keyword: `${PREFIX}cust-k-1`, page: 1, pageSize: 20 } as never);
    const hitNames = custHits.list.map((r) => r.name);
    if (!hitNames.includes(`${PREFIX}cust-k-1`)) fail(`客户列表搜 "…cust-k-1" 没命中（命中 ${hitNames.length} 行）`);
    if (hitNames.includes(`${PREFIX}cust-k2-1`)) fail('客户列表搜 "…cust-k-1" 也命中了 …cust-k2-1（精确阶段退化成了分词）');

    // 销售/退货：库里不一定有引用临时商品的上游单据，所以断言"切换不抛错且精确不宽于分词"。
    const saleSvc = new SaleQueryService(prisma as unknown as PrismaService);
    const saleNarrow = await saleSvc.list({ keyword: `${PREFIX}k-1`, page: 1, pageSize: 5 } as never);
    const saleLoose = await saleSvc.list({ keyword: `${PREFIX}k 1`, page: 1, pageSize: 5 } as never);
    if (!(saleNarrow.total <= saleLoose.total)) {
      fail(`销售列表搜索口径异常：精确 ${saleNarrow.total} > 分词 ${saleLoose.total}`);
    }

    const returnSvc = new SaleReturnQueryService(prisma as unknown as PrismaService);
    const retNarrow = await returnSvc.list({ keyword: `${PREFIX}k-1`, page: 1, pageSize: 5 } as never);
    const retLoose = await returnSvc.list({ keyword: `${PREFIX}k 1`, page: 1, pageSize: 5 } as never);
    if (!(retNarrow.total <= retLoose.total)) {
      fail(`退货列表搜索口径异常：精确 ${retNarrow.total} > 分词 ${retLoose.total}`);
    }

    // 上一组只证明"不抛错、不更宽"；再证明条目表那支**真的能命中**——否则精确阶段恒 0、
    // 永远走回退，<= 断言会假绿。用库里已有的单据（不新建业务单据），有数据才断言。
    const anySaleItem = await prisma.salesOrderItem.findFirst({
      where: { productCode: { not: '' } },
      select: { productCode: true },
    });
    if (anySaleItem) {
      const hit = await saleSvc.list({ keyword: anySaleItem.productCode, page: 1, pageSize: 5 } as never);
      if (hit.total < 1) fail(`销售列表搜 "${anySaleItem.productCode}" 零命中（条目表精确支失效，永远走回退）`);
      const miss = await saleSvc.list({ keyword: `${anySaleItem.productCode}zz`, page: 1, pageSize: 5 } as never);
      if (miss.total !== 0) fail(`销售列表搜 "${anySaleItem.productCode}zz" 命中 ${miss.total} 条（不该命中）`);
    }

    const anyReturnItem = await prisma.saleReturnItem.findFirst({
      where: { productCode: { not: '' } },
      select: { productCode: true },
    });
    if (anyReturnItem) {
      const hit = await returnSvc.list({ keyword: anyReturnItem.productCode, page: 1, pageSize: 5 } as never);
      if (hit.total < 1) fail(`退货列表搜 "${anyReturnItem.productCode}" 零命中（条目表精确支失效，永远走回退）`);
    }

    console.log(
      'probe:search PASS — 三形态索引 + 两阶段检索 18 项断言全部成立（含纯符号关键词不 500、库存/客户/销售/退货四处列表与商品同口径、条目表精确支真能命中）',
    );
  } finally {
    if (custIds.length > 0) {
      await prisma.customer.deleteMany({ where: { id: { in: custIds } } });
      const leftCust = await prisma.customer.count({ where: { name: { startsWith: PREFIX } } });
      if (leftCust > 0) fail(`清理不干净，残留 ${leftCust} 条临时客户`);
    }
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
