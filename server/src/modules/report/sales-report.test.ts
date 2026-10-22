import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSalesReport,
  contributionsOfDiscountedOrder,
  netPlusTaxEquals,
} from './sales-report.js';

/**
 * 销售报表口径回归（2026-10-22 审计重写）：
 * 报表销售额/税额必须与详情页开票参考（invoiceReference）同源，一分不差；
 * 排序必须是数值序（旧实现按 ::text 别名排序，9.00 会排在 100.00 前面）；
 * product 维度不得丢自定义行、单数不得退化成明细行数。
 */

const plain = (k: string, cnt: number, net: string, tax: string) => ({ k, cnt, net, tax });

describe('buildSalesReport：无优惠单 SQL 聚合直出', () => {
  it('净额/税额原样归集，单数直接累加', () => {
    const rows = buildSalesReport([plain('2026-10-01', 3, '300.00', '39.00')], [], 'day');
    assert.deepEqual(rows, [
      { key: '2026-10-01', orderCount: 3, salesAmount: '300.00', taxAmount: '39.00' },
    ]);
  });

  it('同一维度多行（分桶）合并', () => {
    const rows = buildSalesReport(
      [plain('张三', 2, '100.00', '13.00'), plain('张三', 1, '50.00', '0.00')],
      [],
      'customer',
    );
    assert.deepEqual(rows, [
      { key: '张三', orderCount: 3, salesAmount: '150.00', taxAmount: '13.00' },
    ]);
  });
});

describe('buildSalesReport：有优惠单走 invoiceReference（与详情页同源）', () => {
  const items = [
    { amount: '100.00', taxAmount: '13.00', taxRate: 13, productKey: 'A' },
    { amount: '50.00', taxAmount: '0.00', taxRate: 0, productKey: 'B' },
  ];

  it('day 维度：净额 140.80 + 税额 12.20 = 应收 153.00（旧口径会算成 140.00/13.00）', () => {
    const contributions = contributionsOfDiscountedOrder({
      orderId: '1',
      orderKey: '2026-10-01',
      items,
      discount: '10.00',
    });
    const rows = buildSalesReport([], contributions, 'day');
    assert.deepEqual(rows, [
      { key: '2026-10-01', orderCount: 1, salesAmount: '140.80', taxAmount: '12.20' },
    ]);
    assert.equal(netPlusTaxEquals('140.80', '12.20', '153.00'), true);
  });

  it('product 维度：优惠按行分摊后逐品归集，合计仍等于应收', () => {
    const contributions = contributionsOfDiscountedOrder({
      orderId: '1',
      orderKey: null,
      items,
      discount: '10.00',
    });
    const rows = buildSalesReport([], contributions, 'product');
    assert.deepEqual(rows, [
      { key: 'A', orderCount: 1, salesAmount: '93.87', taxAmount: '12.20' },
      { key: 'B', orderCount: 1, salesAmount: '46.93', taxAmount: '0.00' },
    ]);
  });

  it('100% 优惠（赠送）：净额与税额都是 0，绝不产出负收入', () => {
    const contributions = contributionsOfDiscountedOrder({
      orderId: '9',
      orderKey: '2026-10-02',
      items: [{ amount: '100.00', taxAmount: '13.00', taxRate: 13, productKey: 'A' }],
      discount: '113.00',
    });
    const rows = buildSalesReport([], contributions, 'day');
    assert.deepEqual(rows, [
      { key: '2026-10-02', orderCount: 1, salesAmount: '0.00', taxAmount: '0.00' },
    ]);
  });

  it('同一单多行命中同一商品：单数只算 1（不是行数）', () => {
    const contributions = contributionsOfDiscountedOrder({
      orderId: '7',
      orderKey: null,
      items: [
        { amount: '10.00', taxAmount: '0.00', taxRate: 0, productKey: 'A' },
        { amount: '20.00', taxAmount: '0.00', taxRate: 0, productKey: 'A' },
      ],
      discount: '3.00',
    });
    const rows = buildSalesReport([], contributions, 'product');
    assert.deepEqual(rows, [{ key: 'A', orderCount: 1, salesAmount: '27.00', taxAmount: '0.00' }]);
  });

  it('无优惠单与优惠单合并到同一桶', () => {
    const contributions = contributionsOfDiscountedOrder({
      orderId: '2',
      orderKey: '2026-10-03',
      items,
      discount: '10.00',
    });
    const rows = buildSalesReport([plain('2026-10-03', 1, '200.00', '26.00')], contributions, 'day');
    assert.deepEqual(rows, [
      { key: '2026-10-03', orderCount: 2, salesAmount: '340.80', taxAmount: '38.20' },
    ]);
  });
});

describe('buildSalesReport：排序', () => {
  it('金额降序按数值而非字典序（9.00 / 20.00 / 100.00）', () => {
    const rows = buildSalesReport(
      [plain('大客户', 1, '9.00', '0.00'), plain('中客户', 1, '20.00', '0.00'), plain('小客户', 1, '100.00', '0.00')],
      [],
      'customer',
    );
    assert.deepEqual(
      rows.map((r) => r.key),
      ['小客户', '中客户', '大客户'],
    );
  });

  it('day 维度按日期升序（ISO 字典序 = 时间序，安全）', () => {
    const rows = buildSalesReport(
      [plain('2026-10-03', 1, '1.00', '0.00'), plain('2026-10-01', 1, '9.00', '0.00')],
      [],
      'day',
    );
    assert.deepEqual(
      rows.map((r) => r.key),
      ['2026-10-01', '2026-10-03'],
    );
  });
});

describe('contributionsOfDiscountedOrder：自定义行', () => {
  it('product 维度保留自定义行（名称快照为 key），不再被 JOIN products 丢掉', () => {
    const contributions = contributionsOfDiscountedOrder({
      orderId: '3',
      orderKey: null,
      items: [{ amount: '4.00', taxAmount: '0.00', taxRate: 0, productKey: '自定义商品' }],
      discount: '0.00',
    });
    const rows = buildSalesReport([], contributions, 'product');
    assert.deepEqual(rows, [
      { key: '自定义商品', orderCount: 1, salesAmount: '4.00', taxAmount: '0.00' },
    ]);
  });
});
