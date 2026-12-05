import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toDbId, toDbIds, toWireId, toWireIdOrNull } from './wire-id.js';
import { BizException } from '../exceptions/biz.exception.js';

describe('toDbId', () => {
  it('规范十进制字符串转 bigint', () => {
    assert.equal(toDbId('1'), 1n);
    assert.equal(toDbId('9223372036854775807'), 9223372036854775807n);
  });

  it('拒绝空串、0、前导零、符号、空白、小数', () => {
    for (const bad of ['', '0', '01', '+1', '-1', ' 1', '1 ', '1.0', '1e3']) {
      assert.throws(() => toDbId(bad), BizException, bad);
    }
  });

  it('拒绝超过 bigint 上限的值', () => {
    assert.throws(() => toDbId('9223372036854775808'), BizException);
    assert.throws(() => toDbId('9999999999999999999'), BizException);
  });
});

describe('toWireId', () => {
  it('bigint 转十进制字符串（超 2^53 也不丢精度）', () => {
    assert.equal(toWireId(1n), '1');
    assert.equal(toWireId(BigInt(Number.MAX_SAFE_INTEGER)), '9007199254740991');
    assert.equal(toWireId(9223372036854775807n), '9223372036854775807');
  });
});

describe('toDbIds', () => {
  it('入口收口：字符串去重、转 bigint 升序', () => {
    assert.deepEqual(toDbIds(['10', '2', '5', '2']), [2n, 5n, 10n]);
  });

  it('非法 id 抛 BizException', () => {
    assert.throws(() => toDbIds(['1', 'abc']), BizException);
  });
});

describe('toWireIdOrNull', () => {
  it('null 与 undefined 保持 null', () => {
    assert.equal(toWireIdOrNull(null), null);
    assert.equal(toWireIdOrNull(undefined), null);
    assert.equal(toWireIdOrNull(7n), '7');
  });
});
