import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, SALE_ITEM_KIND } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import {
  assertNoDuplicateProducts,
  assertProductsPresent,
  missingProductIds,
} from './sale-guard.js';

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

describe('assertNoDuplicateProducts（明细判重）', () => {
  it('重复时抛 ORDER_ITEM_PRODUCT_DUPLICATED，message 带规格且 details 含下标', () => {
    const byId = new Map([
      [7n, { name: '可乐', spec: '500ml' }],
      [3n, { name: '雪碧', spec: null }],
      [9n, { name: '芬达', spec: '330ml' }],
    ]);
    assert.throws(
      () =>
        assertNoDuplicateProducts(
          [
            { kind: SALE_ITEM_KIND.STANDARD, productId: '7' },
            { kind: SALE_ITEM_KIND.CUSTOM },
            { kind: SALE_ITEM_KIND.STANDARD, productId: '3' },
            { kind: SALE_ITEM_KIND.STANDARD, productId: '7' },
            { kind: SALE_ITEM_KIND.STANDARD, productId: '3' },
            { kind: SALE_ITEM_KIND.STANDARD, productId: '9' },
          ],
          byId,
        ),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.ORDER.ITEM_PRODUCT_DUPLICATED);
        assert.notEqual(err.bizCode, ERR.VALIDATION.FAILED);
        assert.equal(err.bizMessage, '明细中存在重复商品（可乐（500ml）、雪碧），请合并同商品行');
        assert.deepEqual(err.bizDetails, [
          { productId: '7', name: '可乐', spec: '500ml', indices: [0, 3] },
          { productId: '3', name: '雪碧', spec: null, indices: [2, 4] },
        ]);
        return true;
      },
    );
  });

  it('message 截断前 5 个重复名', () => {
    const ids = [1n, 2n, 3n, 4n, 5n, 6n, 7n];
    const byId = new Map(ids.map((id) => [id, { name: `商品${id}`, spec: null }]));
    assert.throws(
      () =>
        assertNoDuplicateProducts(
          ids.flatMap((id) => [
            { kind: SALE_ITEM_KIND.STANDARD, productId: String(id) },
            { kind: SALE_ITEM_KIND.STANDARD, productId: String(id) },
          ]),
          byId,
        ),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizMessage, '明细中存在重复商品（商品1、商品2、商品3、商品4、商品5），请合并同商品行');
        return true;
      },
    );
  });

  it('无重复或仅自定义行不抛', () => {
    const byId = new Map([
      [1n, { name: 'a', spec: null }],
      [2n, { name: 'b', spec: null }],
    ]);
    assert.doesNotThrow(() =>
      assertNoDuplicateProducts(
        [
          { kind: SALE_ITEM_KIND.STANDARD, productId: '1' },
          { kind: SALE_ITEM_KIND.CUSTOM },
          { kind: SALE_ITEM_KIND.CUSTOM },
          { kind: SALE_ITEM_KIND.STANDARD, productId: '2' },
        ],
        byId,
      ),
    );
    assert.doesNotThrow(() => assertNoDuplicateProducts([], byId));
  });
});
