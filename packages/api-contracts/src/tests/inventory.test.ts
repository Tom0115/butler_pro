import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEXT_LIMITS } from '../core/text-limits.js';
import {
  INVENTORY_ADJUST_DIRECTIONS,
  INVENTORY_ADJUST_REASONS,
  INVENTORY_ADJUST_REMARK_MAX,
  InventoryAdjustCreateSchema,
  composeAdjustRecordRemark,
} from '../inventory/adjust.js';
import { STOCK_WARNING_TYPES } from '../inventory/stock.js';

test('composeAdjustRecordRemark：方向（原因）：备注 形态逐字钉死', () => {
  assert.equal(
    composeAdjustRecordRemark(INVENTORY_ADJUST_DIRECTIONS.LOSS, INVENTORY_ADJUST_REASONS.DAMAGE, '运输碰坏'),
    '报损（破损）：运输碰坏',
  );
  assert.equal(
    composeAdjustRecordRemark(INVENTORY_ADJUST_DIRECTIONS.SURPLUS, INVENTORY_ADJUST_REASONS.OTHER, null),
    '报溢（其他）',
  );
});

test('INVENTORY_ADJUST_REMARK_MAX 随方向×原因闭集派生（前缀含全角括号与冒号）', () => {
  assert.equal(INVENTORY_ADJUST_REMARK_MAX, TEXT_LIMITS.remark - '报损（破损）：'.length);
  assert.equal(INVENTORY_ADJUST_REMARK_MAX, 193);
});

test('adjust：changeQty 零值拒绝全形态，非零含负数放行（报损方向合法）', () => {
  for (const zero of ['0', '0.00', '-0', '-0.00', '000', '0.000']) {
    const parsed = InventoryAdjustCreateSchema.safeParse({
      productId: '1',
      changeQty: zero,
      reason: INVENTORY_ADJUST_REASONS.OTHER,
    });
    assert.equal(parsed.success, false, `changeQty=${zero} 应被拒`);
  }
  for (const nonZero of ['0.01', '-0.01', '1', '-36.00']) {
    const parsed = InventoryAdjustCreateSchema.safeParse({
      productId: '1',
      changeQty: nonZero,
      reason: INVENTORY_ADJUST_REASONS.OTHER,
    });
    assert.equal(parsed.success, true, `changeQty=${nonZero} 应放行`);
  }
});

test('STOCK_WARNING_TYPES 恒为 STOCK_WARNING 的行级三态子集', () => {
  assert.deepEqual([...STOCK_WARNING_TYPES], ['negative', 'low', 'high']);
});
