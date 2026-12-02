import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import {
  assertNoDuplicateProductNames,
  assertProductsPresent,
  isCompletedSalesOrder,
  missingProductIds,
  nextOrderNo,
} from './sale-shared.js';

describe('nextOrderNo（计数器取号）', () => {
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

  it('返回 前缀 + yyyyMMdd + - + 4 位序号', async () => {
    const { db } = fakeDb(7);
    const no = await nextOrderNo(db as never, 'sales_orders');
    assert.match(no, /^XS\d{8}-0007$/, `实际 ${no}`);
  });

  it('序号补零到 4 位（1 → 0001；超过 4 位不截断）', async () => {
    const a = await nextOrderNo(fakeDb(1).db as never, 'sales_orders');
    assert.match(a, /^XS\d{8}-0001$/);
    const b = await nextOrderNo(fakeDb(12345).db as never, 'sales_orders');
    assert.match(b, /^XS\d{8}-12345$/);
  });

  it('两类单据各有固定前缀', async () => {
    const cases: Array<[string, RegExp]> = [
      ['sales_orders', /^XS/],
      ['sale_return_orders', /^TH/],
    ];
    for (const [table, re] of cases) {
      const no = await nextOrderNo(fakeDb(1).db as never, table as never);
      assert.match(no, re, `${table} 前缀不符：${no}`);
    }
  });

  it('日期段与 formatDate（东八区）一致', async () => {
    const { formatDate } = await import('../../common/utils/date.js');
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

    assert.equal(params[1], 'XS');
    assert.match(String(params[2]), /^\d{4}-\d{2}-\d{2}$/);
    assert.match(String(params[0]), /ON CONFLICT \(scope, day\)/);
    assert.match(String(params[0]), /RETURNING seq/);
  });
});

describe('missingProductIds（商品存在性纯函数）', () => {
  it('全部存在：返回空数组', () => {
    assert.deepEqual(missingProductIds(['1', '2'], [1n, 2n]), []);
  });

  it('单个缺失：返回该 id', () => {
    assert.deepEqual(missingProductIds(['1', '2'], [1n]), ['2']);
  });

  it('多个缺失：去重后升序，忽略 null/undefined', () => {
    assert.deepEqual(missingProductIds(['5', null, '3', '5', undefined, '4'], [5n]), ['3', '4']);
  });
});

describe('assertProductsPresent（统一 PRODUCT_NOT_FOUND）', () => {
  it('缺失时抛 PRODUCT_NOT_FOUND，details 带全量 missingProductIds，不再抛 VALIDATION_FAILED', () => {
    assert.throws(
      () => assertProductsPresent(['1', '2', '3'], [1n]),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.PRODUCT.NOT_FOUND);
        assert.notEqual(err.bizCode, ERR.VALIDATION.FAILED);
        assert.deepEqual(err.bizDetails, { missingProductIds: ['2', '3'] });
        assert.match(err.bizMessage, /商品 2、3 不存在/);
        return true;
      },
    );
  });

  it('message 只列前 5 个，details 保留全量', () => {
    assert.throws(
      () => assertProductsPresent(['1', '2', '3', '4', '5', '6', '7'], [1n]),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizMessage, '商品 2、3、4、5、6 不存在');
        assert.deepEqual(err.bizDetails, { missingProductIds: ['2', '3', '4', '5', '6', '7'] });
        return true;
      },
    );
  });

  it('全部存在时不抛', () => {
    assert.doesNotThrow(() => assertProductsPresent(['1', null], [1n]));
  });
});

describe('assertNoDuplicateProductNames（明细判重）', () => {
  it('重复时抛 ORDER_ITEM_PRODUCT_DUPLICATED，message 列出全部重复商品名', () => {
    assert.throws(
      () =>
        assertNoDuplicateProductNames([
          { id: 7n, name: '可乐' },
          { id: 3n, name: '雪碧' },
          { id: 7n, name: '可乐' },
          { id: 3n, name: '雪碧' },
          { id: 9n, name: '芬达' },
        ]),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.ORDER.ITEM_PRODUCT_DUPLICATED);
        assert.notEqual(err.bizCode, ERR.VALIDATION.FAILED);
        assert.equal(err.bizMessage, '明细中存在重复商品（可乐、雪碧），请合并同商品行');
        return true;
      },
    );
  });

  it('message 截断前 5 个重复名', () => {
    assert.throws(
      () =>
        assertNoDuplicateProductNames(
          [1n, 2n, 3n, 4n, 5n, 6n, 7n].flatMap((id) => [
            { id, name: `商品${id}` },
            { id, name: `商品${id}` },
          ])),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizMessage, '明细中存在重复商品（商品1、商品2、商品3、商品4、商品5），请合并同商品行');
        return true;
      },
    );
  });

  it('无重复不抛', () => {
    assert.doesNotThrow(() => assertNoDuplicateProductNames([{ id: 1n, name: 'a' }, { id: 2n, name: 'b' }]));
    assert.doesNotThrow(() => assertNoDuplicateProductNames([]));
  });
});

test('isCompletedSalesOrder：仅 completed 可编辑/开票', () => {
  assert.equal(isCompletedSalesOrder('completed'), true);
  assert.equal(isCompletedSalesOrder('cancelled'), false);
  assert.equal(isCompletedSalesOrder('pending'), false);
});
