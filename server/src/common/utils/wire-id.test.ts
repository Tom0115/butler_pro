import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ID_RANGE_MESSAGE, ID_SHAPE_MESSAGE, isWireIdShape } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { canonicalDbIds, compareDbId, toDbId, toDbIds, toWireId, toWireIdOrNull } from './wire-id.js';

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

describe('toDbId 与契约谓词/文案同源', () => {
  it('字形门消费契约 isWireIdShape，文案取 ID_SHAPE_MESSAGE', () => {
    for (const bad of ['', '0', '01', '+1', '-1', ' 1', '1 ', '1.0', '1e3', 'x']) {
      assert.equal(isWireIdShape(bad), false, bad);
      assert.throws(
        () => toDbId(bad),
        (e: unknown) => e instanceof BizException && e.bizMessage === ID_SHAPE_MESSAGE,
        bad,
      );
    }
  });

  it('范围门文案取 ID_RANGE_MESSAGE（19 位字形放行、值超 int8 上限拒绝）', () => {
    assert.equal(isWireIdShape('9999999999999999999'), true);
    assert.throws(
      () => toDbId('9223372036854775808'),
      (e: unknown) => e instanceof BizException && e.bizMessage === ID_RANGE_MESSAGE,
    );
  });
});

describe('toDbId 的 bigint 直传', () => {
  it('DB 源 bigint 原样放行（信任路径：int8 列 + check-wire-id 双重结构保证）', () => {
    assert.equal(toDbId(7n), 7n);
    assert.equal(toDbId(9223372036854775807n), 9223372036854775807n);
  });
});

describe('toWireId', () => {
  it('bigint 转十进制字符串（超 2^53 也不丢精度）', () => {
    assert.equal(toWireId(1n), '1');
    assert.equal(toWireId(BigInt(Number.MAX_SAFE_INTEGER)), '9007199254740991');
    assert.equal(toWireId(9223372036854775807n), '9223372036854775807');
  });

  it('number 须为正安全整数，否则拒绝（算术域唯一穿行面的守卫）', () => {
    assert.equal(toWireId(7), '7');
    assert.throws(() => toWireId(1.5), BizException);
    assert.throws(() => toWireId(0), BizException);
    assert.throws(() => toWireId(-1), BizException);
    assert.throws(() => toWireId(2 ** 53), BizException);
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

describe('canonicalDbIds', () => {
  it('去重升序，接受数组与 Set 等可迭代输入（DB 源 bigint 信任路径，不校验）', () => {
    assert.deepEqual(canonicalDbIds([10n, 2n, 5n, 2n]), [2n, 5n, 10n]);
    assert.deepEqual(canonicalDbIds(new Set([10n, 2n])), [2n, 10n]);
    assert.deepEqual(canonicalDbIds([]), []);
  });
});

describe('compareDbId', () => {
  it('三态比较并可直接作 sort 比较器（锁序 canonical 化原语）', () => {
    assert.equal(compareDbId(1n, 2n), -1);
    assert.equal(compareDbId(2n, 1n), 1);
    assert.equal(compareDbId(2n, 2n), 0);
    assert.deepEqual([10n, 2n, 5n].sort(compareDbId), [2n, 5n, 10n]);
  });
});

describe('toWireIdOrNull', () => {
  it('null 与 undefined 保持 null', () => {
    assert.equal(toWireIdOrNull(null), null);
    assert.equal(toWireIdOrNull(undefined), null);
    assert.equal(toWireIdOrNull(7n), '7');
    assert.equal(toWireIdOrNull(7), '7');
  });
});
