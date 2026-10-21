import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextOrderNo } from './order-no.js';
import { Prisma } from '../../generated/prisma-client/client.js';

// 单号生成单测（2026-10-21 加固：MAX+1 → 计数器原子取号）。
//
// 这里只测**纯逻辑层**（不连库）：取号 SQL 的并发行为由真库探针 probe:orderno 覆盖。
// 本文件用假的 db 客户端捕获 SQL 参数，断言：
//   1. 前缀由表名白名单决定（不信任调用方传的 prefix）
//   2. 日期段取东八区日历日（进程 TZ 无关）
//   3. 返回格式 = 前缀 + yyyyMMdd + '-' + 4 位补零
//   4. 计数器没返回序号时显式抛错（不静默产出坏单号）

/** 构造一个只响应 $queryRaw 的假客户端，记录收到的参数并返回指定 seq */
function fakeDb(seq: number | undefined) {
  const calls: unknown[][] = [];
  return {
    calls,
    db: {
      $queryRaw: (async (strings: TemplateStringsArray, ...values: unknown[]) => {
        calls.push([strings.join('?'), ...values]);
        return seq === undefined ? [] : [{ seq }];
      }) as unknown as Prisma.TransactionClient['$queryRaw'],
    },
  };
}

describe('nextOrderNo（计数器取号）', () => {
  it('返回 前缀 + yyyyMMdd + - + 4 位序号', async () => {
    const { db } = fakeDb(7);
    const no = await nextOrderNo(db as never, 'sales_orders');
    assert.match(no, /^XS\d{8}-0007$/, `实际 ${no}`);
  });

  it('序号补零到 4 位（1 → 0001；超过 4 位不截断）', async () => {
    const a = await nextOrderNo(fakeDb(1).db as never, 'payments');
    assert.match(a, /^SK\d{8}-0001$/);
    const b = await nextOrderNo(fakeDb(12345).db as never, 'payments');
    assert.match(b, /^SK\d{8}-12345$/);
  });

  it('前缀由表名白名单决定，忽略调用方传入的 prefix', async () => {
    // 兼容旧签名：第三个参数传了也无效，防止有人传错前缀造出跨表混用的号
    const no = await nextOrderNo(fakeDb(1).db as never, 'opening_debts', 'WRONG');
    assert.match(no, /^QC\d{8}-0001$/, `实际 ${no}`);
  });

  it('六类单据各有固定前缀', async () => {
    const cases: Array<[string, RegExp]> = [
      ['sales_orders', /^XS/],
      ['sale_return_orders', /^TH/],
      ['stocktakings', /^PD/],
      ['purchase_orders', /^CG/],
      ['payments', /^SK/],
      ['opening_debts', /^QC/],
    ];
    for (const [table, re] of cases) {
      const no = await nextOrderNo(fakeDb(1).db as never, table as never);
      assert.match(no, re, `${table} 前缀不符：${no}`);
    }
  });

  it('日期段与 formatDate（东八区）一致', async () => {
    const { formatDate } = await import('./date.js');
    const no = await nextOrderNo(fakeDb(1).db as never, 'sales_orders');
    const ymd = formatDate(new Date()).replace(/-/g, '');
    assert.equal(no, `XS${ymd}-0001`);
  });

  it('计数器未返回序号时抛错（不静默产出坏单号）', async () => {
    await assert.rejects(
      () => nextOrderNo(fakeDb(undefined).db as never, 'sales_orders'),
      /单号计数器未返回序号/,
    );
  });

  it('取号 SQL 用参数位绑定 scope 与日期（无拼接注入面）', async () => {
    const { calls, db } = fakeDb(1);
    await nextOrderNo(db as never, 'sales_orders');
    assert.equal(calls.length, 1);
    const params = calls[0];
    // params = [sql, scope, day]
    assert.equal(params[1], 'XS');
    assert.match(String(params[2]), /^\d{4}-\d{2}-\d{2}$/);
    assert.match(String(params[0]), /ON CONFLICT \(scope, day\)/);
    assert.match(String(params[0]), /RETURNING seq/);
  });
});
