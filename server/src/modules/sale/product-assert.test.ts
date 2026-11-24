import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { assertProductsPresent, missingProductIds } from './product-assert.js';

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
