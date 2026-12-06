import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { StockListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { buildProductSearchPlan } from '../product/item/product-search.js';
import { toStockListRow, toStockRecordRow, type StockListRawRow, type StockRecordRawRow } from './inventory-dto.js';
import { InventoryQueryService } from './inventory-query.service.js';

function flattenTemplate(q: TemplateStringsArray, values: unknown[]): string {
  let out = '';
  const strs = [...q];
  values.forEach((v, i) => {
    out += strs[i];
    if (v && typeof v === 'object' && typeof (v as { sql?: unknown }).sql === 'string') {
      out += (v as { sql: string }).sql;
    } else {
      out += '?';
    }
  });
  return out + (strs[values.length] ?? '');
}

function fakePrisma(rowsFactory: () => unknown[] = () => []) {
  const cteCalls: string[] = [];
  const db = {
    $queryRaw: async (q: TemplateStringsArray, ...values: unknown[]) => {
      cteCalls.push(flattenTemplate(q, values));
      return rowsFactory();
    },
    brand: { findMany: async () => [] },
  } as unknown as PrismaService;
  return { db, cteCalls };
}

function stockRow(over: Partial<StockListRawRow> = {}): StockListRawRow & { id: bigint } {
  return {
    id: 5n,
    code: 'A-01',
    name: '测试品',
    spec: null,
    status: 'enabled',
    minStock: null,
    maxStock: null,
    categoryName: null,
    brandName: null,
    unitName: '个',
    qty: '0.00',
    totalCount: 1n,
    totalQty: '0.00',
    ...over,
  } as StockListRawRow & { id: bigint };
}

function recordRow(over: Partial<StockRecordRawRow> = {}): StockRecordRawRow & { id: bigint } {
  return {
    id: 9n,
    code: 'A-01',
    productName: '测试品',
    spec: null,
    changeQty: '-3.00',
    afterQty: '7.00',
    bizType: 'adjust',
    bizId: null,
    remark: '报损（破损）：压坏',
    operatorName: '测试员',
    createdAt: new Date('2026-12-06T10:30:00+08:00'),
    saleOrderNo: null,
    saleCustomerName: null,
    returnNo: null,
    returnCustomerName: null,
    totalCount: 1n,
    ...over,
  } as StockRecordRawRow & { id: bigint };
}

describe('toStockListRow / toStockRecordRow（行映射）', () => {
  it('warningType 由 plan 真相表单源判定：负/低/高/正常', () => {
    assert.equal(toStockListRow(stockRow({ qty: '-2.00', minStock: '10.00' })).warningType, 'negative');
    assert.equal(toStockListRow(stockRow({ qty: '3.00', minStock: '10.00' })).warningType, 'low');
    assert.equal(toStockListRow(stockRow({ qty: '200.00', maxStock: '100.00' })).warningType, 'high');
    assert.equal(toStockListRow(stockRow({ qty: '50.00', minStock: '10.00', maxStock: '100.00' })).warningType, null);
  });

  it('无库存行按 0 计，数量两位归一', () => {
    const row = toStockListRow(stockRow({ qty: null }));
    assert.equal(row.qty, '0.00');
    assert.equal(row.productId, '5');
    assert.equal(row.minStock, null);
  });

  it('流水行：单号/客户名销售优先退货兜底，bizTypeName 契约名回填，未知 bizType 原样兜底', () => {
    const sale = toStockRecordRow(recordRow({ saleOrderNo: 'XS1', returnNo: 'TH2', saleCustomerName: '甲', returnCustomerName: '乙' }));
    assert.equal(sale.orderNo, 'XS1');
    assert.equal(sale.customerName, '甲');
    const ret = toStockRecordRow(recordRow({ returnNo: 'TH2', returnCustomerName: '乙' }));
    assert.equal(ret.orderNo, 'TH2');
    assert.equal(ret.customerName, '乙');
    assert.equal(toStockRecordRow(recordRow({ bizType: 'sale_out' })).bizTypeName, '销售出库');
    assert.equal(toStockRecordRow(recordRow({ bizType: 'ghost' })).bizTypeName, 'ghost');
    assert.equal(toStockRecordRow(recordRow({ bizId: null })).bizId, null);
    assert.match(toStockRecordRow(recordRow()).createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });
});

describe('stockList（读四形态 list）', () => {
  it('无关键词：单条 CTE 单相位，行映射 + total + totalQty 汇总', async () => {
    const { db, cteCalls } = fakePrisma(() => [stockRow({ qty: '-2.00', totalQty: '-2.00' })]);
    const r = await new InventoryQueryService(db).stockList({ page: 1, pageSize: 20 });
    assert.equal(cteCalls.length, 1);
    assert.match(cteCalls[0] ?? '', /WITH matched AS/);
    assert.equal(r.total, 1);
    assert.deepEqual(r.totals, { totalQty: '-2.00' });
    assert.deepEqual(
      r.list.map((row) => [row.productId, row.warningType]),
      [['5', 'negative']],
    );
  });

  it('hideZero 过滤片段渲染 COALESCE <> 0（零库存行隐藏、负库存恒显示）', async () => {
    const { db, cteCalls } = fakePrisma();
    await new InventoryQueryService(db).stockList({ page: 1, pageSize: 20, hideZero: true });
    assert.match(cteCalls[0] ?? '', /COALESCE\(i\.qty, 0\) <> 0/);
  });

  it('warning 筛选片段与预警真相表同源（warned 三支并集）', async () => {
    const { db, cteCalls } = fakePrisma();
    const q = { page: 1, pageSize: 20, warning: 'warned' } as StockListQuery;
    await new InventoryQueryService(db).stockList(q);
    assert.match(cteCalls[0] ?? '', /COALESCE\(i\.qty, 0\) < 0\) OR \(COALESCE\(i\.qty, 0\) >= 0 AND products\.min_stock/);
  });

  it('搜索阶梯：precise 命中即返（单相位）', async () => {
    const { db, cteCalls } = fakePrisma(() => [stockRow()]);
    const r = await new InventoryQueryService(db).stockList({ page: 1, pageSize: 20, keyword: '墙壁开关' });
    assert.equal(cteCalls.length, 1);
    assert.equal(r.total, 1);
  });

  it('搜索阶梯：precise 落空落 fallback 命中（两相位，纯中文无切分档）', async () => {
    const plan = buildProductSearchPlan('墙壁开关');
    assert.equal(plan.looseWords, null);
    let n = 0;
    const { db, cteCalls } = fakePrisma(() => (++n === 2 ? [stockRow()] : []));
    const r = await new InventoryQueryService(db).stockList({ page: 1, pageSize: 20, keyword: '墙壁开关' });
    assert.equal(cteCalls.length, 2);
    assert.equal(r.total, 1);
  });

  it('搜索阶梯：混排词三档兜底（precise → fallback → fallback-split）', async () => {
    const plan = buildProductSearchPlan('led灯珠');
    assert.ok(plan.looseWords != null);
    const { db, cteCalls } = fakePrisma(() => []);
    const r = await new InventoryQueryService(db).stockList({ page: 1, pageSize: 20, keyword: 'led灯珠' });
    assert.equal(cteCalls.length, 3);
    assert.equal(r.total, 0);
  });
});

describe('stockWarningCount（预警计数，口径统一含负库存）', () => {
  it('计数透传，SQL 为 warned 三支并集（含 negative 分支）且仅启用商品', async () => {
    const { db, cteCalls } = fakePrisma(() => [{ count: 12n }]);
    const r = await new InventoryQueryService(db).stockWarningCount();
    assert.deepEqual(r, { count: 12 });
    const sql = cteCalls[0] ?? '';
    assert.match(sql, /p\.status = \?::"ProductStatus"/);
    assert.match(sql, /COALESCE\(i\.qty, 0\) < 0/);
    assert.match(sql, /p\.min_stock IS NOT NULL/);
    assert.match(sql, /p\.max_stock IS NOT NULL/);
  });
});

describe('recordList（流水读形态）', () => {
  it('productId 精确过滤走等值条件，行映射透传', async () => {
    const { db, cteCalls } = fakePrisma(() => [recordRow()]);
    const r = await new InventoryQueryService(db).recordList({ page: 1, pageSize: 20, productId: '5' });
    assert.match(cteCalls[0] ?? '', /r\.product_id = \?/);
    assert.equal(r.total, 1);
    assert.deepEqual(
      r.list.map((row) => [row.id, row.bizType, row.bizTypeName, row.changeQty]),
      [['9', 'adjust', '调整', '-3.00']],
    );
  });

  it('bizType 过滤渲染等值片段', async () => {
    const { db, cteCalls } = fakePrisma(() => []);
    await new InventoryQueryService(db).recordList({ page: 1, pageSize: 20, bizType: 'sale_out' });
    assert.match(cteCalls[0] ?? '', /r\.biz_type = \?/);
  });
});
