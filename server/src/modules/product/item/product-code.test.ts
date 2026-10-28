import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nextAvailableCode } from './product-code.js';

// 编码顺延纯逻辑（maxNumericCode 连库，由行为基线烟测覆盖；next-code 断言在烟测里）。

describe('nextAvailableCode', () => {
  it('从起点顺延第一个未占用编码', () => {
    assert.equal(nextAvailableCode(1000n, new Set()), 1001n);
    assert.equal(nextAvailableCode(1004n, new Set(['1005'])), 1006n);
  });

  it('跳过连续占用的手填编码', () => {
    assert.equal(
      nextAvailableCode(1000n, new Set(['1001', '1002', '1003', '1099'])),
      1004n,
    );
  });
});
