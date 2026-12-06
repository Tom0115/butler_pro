
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { buildProductSearchText } from '../src/modules/product/item/product-search-text.js';
import { buildItemSearchText } from '../src/modules/sale/item-search-text.js';
import { dupKeyOf } from '../src/modules/product/item/product-write.js';
import { normalizeForDup } from '@butler/api-contracts';
import { ProductQueryService } from '../src/modules/product/item/product-query.service.js';
import { InventoryQueryService } from '../src/modules/inventory/inventory-query.service.js';
import { CustomerService } from '../src/modules/customer/customer.service.js';
import { CustomerQueryService } from '../src/modules/customer/customer-query.service.js';
import { OperationLogService } from '../src/common/logger/operation-log.service.js';
import { SaleQueryService } from '../src/modules/sale/order/sale-query.service.js';
import { SaleReturnQueryService } from '../src/modules/sale/return/sale-return-query.service.js';
import type { PrismaService } from '../src/common/prisma/prisma.service.js';
import { toDbId } from '../src/common/utils/wire-id.js';

function fail(msg: string): never {
  throw new Error(msg);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const svc = new ProductQueryService(prisma as unknown as PrismaService);

const OPERATOR = { id: 1n, userId: 1, username: 'probe' } as never;
const PREFIX = '__probe_search_';

type Row = { id: string; name: string; code: string };

async function search(keywords: string): Promise<Row[]> {
  const res = await svc.list({ keywords, page: 1, pageSize: 50 } as never);
  return res.list.map((r) => ({ id: r.id, name: r.name, code: r.code }));
}

async function main(): Promise<void> {
  const unit = await prisma.unit.findFirst({ select: { id: true } });
  if (!unit) fail('库里没有单位，无法建临时商品');

  const fixtures: Array<{ name: string; code: string; spec?: string; aliases?: string[] }> = [
    { name: 'K-1型开关', code: '__probe_search_k1' },
    { name: 'K2-1插座', code: '__probe_search_k21' },
    { name: 'SKU-1线', code: '__probe_search_sku1' },
    { name: '可乐（大瓶）', code: '__probe_search_cola' },
    { name: '！！！1w', code: '__probe_search_bang' },
    { name: '可口可乐 330ml', code: '__probe_search_kele' },
    { name: '可口可乐', code: '__probe_search_kele2', spec: '330ml', aliases: ['可乐', '肥宅水'] },
    { name: '__probe_search_후루루차型', code: '__probe_search_kr' },
  ];

  const created: bigint[] = [];
  const fixtureOrderIds: bigint[] = [];

  const custIds: bigint[] = [];
  try {
    for (const f of fixtures) {
      const row = await prisma.product.create({
        data: {
          code: f.code,
          name: f.name,
          spec: f.spec ?? null,
          aliases: f.aliases?.length ? f.aliases.join(',') : null,
          searchText: buildProductSearchText({ name: f.name, code: f.code, spec: f.spec, aliases: f.aliases }),
          nameNorm: normalizeForDup(f.name),
          dupKey: dupKeyOf(f.name, f.spec ?? null, null),
          unitId: unit.id,
          salePrice: '1.00',
        },
        select: { id: true },
      });
      created.push(row.id);
    }

    const fixtureOrder = await prisma.salesOrder.create({
      data: {
        orderNo: `${PREFIX}so1`,
        totalAmount: '10.00',
        saleDate: new Date(),
        creatorId: 1n,
        items: {
          create: [
            {
              productName: '可口可乐',
              unitName: '个',
              spec: '330ml',
              searchText: buildItemSearchText({ name: '可口可乐', spec: '330ml' }),
              qty: '1.00',
              preDiscountUnitPrice: '10.00',
              finalUnitPrice: '10.00',
              lineAmount: '10.00',
            },
          ],
        },
      },
      select: { id: true },
    });
    fixtureOrderIds.push(fixtureOrder.id);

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

    const bang = await search('！');
    if (!bang.some((r) => r.name === '！！！1w')) {
      fail(`搜 "！" 没命中 "！！！1w"（命中 ${bang.length} 行；纯符号关键词走的是 raw 形态）`);
    }

    const nothing = await search('@@@');
    if (nothing.length !== 0) {
      fail(`搜 "@@@" 返回 ${nothing.length} 行，期望 0（纯符号零命中不该退化成不过滤）`);
    }
    const asciiBang = await search('!!!');
    if (!asciiBang.some((r) => r.name === '！！！1w')) {
      fail(`搜 "!!!" 没命中 "！！！1w"（命中 ${asciiBang.length} 行）`);
    }

    const pinyinCompact = await search('kekoukele330ml');
    if (!pinyinCompact.some((r) => r.name === '可口可乐 330ml')) {
      fail(`搜 "kekoukele330ml" 没命中 "可口可乐 330ml"（拼音展开缺紧排变体，建档空格连打漏，命中 ${pinyinCompact.length} 行）`);
    }
    const initialsCompact = await search('kkkl330ml');
    if (!initialsCompact.some((r) => r.name === '可口可乐 330ml')) {
      fail(`搜 "kkkl330ml" 没命中 "可口可乐 330ml"（首字母展开缺紧排变体，命中 ${initialsCompact.length} 行）`);
    }

    const crossMixed = await search('肥宅水330ml');
    if (!crossMixed.some((r) => r.name === '可口可乐')) {
      fail(`搜 "肥宅水330ml" 没命中 可口可乐（别名×规格跨字段连打，2b 兜底切分失效，命中 ${crossMixed.length} 行）`);
    }
    const crossPinyin = await search('feizhaishui330ml');
    if (!crossPinyin.some((r) => r.name === '可口可乐')) {
      fail(`搜 "feizhaishui330ml" 没命中 可口可乐（别名全拼×规格跨字段连打，2b 失效）`);
    }
    const crossInitials = await search('fzs330ml');
    if (!crossInitials.some((r) => r.name === '可口可乐')) {
      fail(`搜 "fzs330ml" 没命中 可口可乐（别名首字母×规格跨字段连打，2b 失效）`);
    }
    const aliasHit = await search('肥宅水');
    if (!aliasHit.some((r) => r.name === '可口可乐')) {
      fail(`搜 "肥宅水" 没命中 可口可乐（别名未进 search_text）`);
    }
    const specHit = await search('330ml');
    if (!specHit.some((r) => r.name === '可口可乐')) {
      fail(`搜 "330ml" 没命中 可口可乐（规格未进 search_text，命中 ${specHit.length} 行）`);
    }
    const negative = await search('插座肥宅水');
    if (negative.length !== 0) {
      fail(`搜 "插座肥宅水" 命中 ${negative.length} 行，期望 0（纯汉字词不该被 2b 切开误召回）`);
    }

    const koreanWords = await search('후루루차 __probe_search');
    const koreanHits = koreanWords.filter((r) => r.name === '__probe_search_후루루차型');
    if (koreanHits.length !== 1 || koreanWords.length !== 1) {
      fail(
        `搜 "후루루차 __probe_search" 命中 ${koreanWords.length} 行，期望恰 1 行韩文夹具（词内容白名单：韩文须成词参与 AND；旧四族枚举下韩文词消失会命中全部夹具）`,
      );
    }

    const stock = await new InventoryQueryService(prisma as unknown as PrismaService).stockList({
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
      new CustomerQueryService(prisma as unknown as PrismaService),
    );
    const customerQuery = new CustomerQueryService(prisma as unknown as PrismaService);
    const custNames = [`${PREFIX}cust-k-1`, `${PREFIX}cust-k2-1`];
    for (const name of custNames) {
      const row = await customerSvc.create({ name } as never, OPERATOR);
      custIds.push(toDbId(row.id));
    }
    const custHits = await customerQuery.list({ keyword: `${PREFIX}cust-k-1`, page: 1, pageSize: 20 } as never);
    const hitNames = custHits.list.map((r) => r.name);
    if (!hitNames.includes(`${PREFIX}cust-k-1`)) fail(`客户列表搜 "…cust-k-1" 没命中（命中 ${hitNames.length} 行）`);
    if (hitNames.includes(`${PREFIX}cust-k2-1`)) fail('客户列表搜 "…cust-k-1" 也命中了 …cust-k2-1（精确阶段退化成了分词）');

    const phoneCust = await customerSvc.create(
      {
        name: `${PREFIX}cust-phone`,
        contact: '张三',
        phone: '13900001111',
        remark: '暗号甲',
      } as never,
      OPERATOR,
    );
    custIds.push(toDbId(phoneCust.id));

    const phoneHits = await customerQuery.list({ keyword: '139-0000', page: 1, pageSize: 20 } as never);
    if (!phoneHits.list.some((r) => r.name === `${PREFIX}cust-phone`)) {
      fail('客户列表搜电话片段 "139-0000" 没命中（phone 未进 search_text / compact needle 失效）');
    }
    const contactHits = await customerQuery.list({ keyword: 'zhangsan', page: 1, pageSize: 20 } as never);
    if (!contactHits.list.some((r) => r.name === `${PREFIX}cust-phone`)) {
      fail('客户列表搜联系人全拼 "zhangsan" 没命中（search_text 写侧失效？）');
    }
    const remarkHits = await customerQuery.list({ keyword: '暗号甲', page: 1, pageSize: 20 } as never);
    if (remarkHits.list.some((r) => r.name === `${PREFIX}cust-phone`)) {
      fail('客户列表搜备注命中了客户（备注应退出关键字检索）');
    }

    const custTwoB = await customerQuery.list({ keyword: '张三13900001111', page: 1, pageSize: 20 } as never);
    if (!custTwoB.list.some((r) => r.name === `${PREFIX}cust-phone`)) {
      fail(
        '搜 "张三13900001111" 没命中联系人+电话客户（2b 兜底切分的客户面：[张三,13900001111] AND；旧单阶段 compact 单 needle 零命中必红）',
      );
    }
    const emptyToken = await prisma.customer.count({
      where: { name: { startsWith: PREFIX }, searchText: '' },
    });
    if (emptyToken > 0) fail(`临时客户出现空 search_text ${emptyToken} 行`);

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

    const saleTwoB = await saleSvc.list({ keyword: '可乐330ml', page: 1, pageSize: 5 } as never);
    const saleBlob = JSON.stringify(saleTwoB.list);
    if (saleTwoB.total !== 1 || !saleBlob.includes(`${PREFIX}so1`)) {
      fail(
        `搜 "可乐330ml" 命中 ${saleTwoB.total} 单，期望恰 1 单销售夹具（2b 兜底切分的销售面：[可乐,330,ml] AND；旧两阶段下零命中必红）`,
      );
    }

    console.log(
      'probe:search PASS — 商品四形态索引 + 两阶段检索 + 2b 兜底切分 + 词内容白名单 + 客户单列检索全部断言成立（含纯符号关键词不 500、库存/客户/销售/退货四处列表与商品同口径、条目表精确支真能命中、客户备注不参与关键字、拼音紧排连打命中、别名×规格跨字段连打命中、纯汉字负例零命中、韩文成词参与 AND、销售面跨字段连打恰中 1 单）',
    );
  } finally {
    if (fixtureOrderIds.length > 0) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrder: { orderNo: { startsWith: PREFIX } } } });
      await prisma.salesOrder.deleteMany({ where: { orderNo: { startsWith: PREFIX } } });
      const leftOrders = await prisma.salesOrder.count({ where: { orderNo: { startsWith: PREFIX } } });
      if (leftOrders > 0) fail(`清理不干净，残留 ${leftOrders} 张临时销售单`);
    }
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
