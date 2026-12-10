import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import {
  discountRateDtoSchema,
  discountRateInputSchema,
  moneyDtoSchema,
  moneyInputSchema,
  nonNegativeQuantityInputSchema,
  positiveQuantityInputSchema,
  quantityDtoSchema,
  quantityInputSchema,
  taxRateDtoSchema,
  taxRateInputSchema,
} from '../core/money-field.js';

function firstIssue(schema: z.ZodType, value: unknown): string | undefined {
  const result = schema.safeParse(value);
  if (result.success) return undefined;
  return result.error.issues[0]?.message;
}

test('moneyInputSchema accepts canonical two-decimal text and rejects extra scale', () => {
  assert.equal(moneyInputSchema().safeParse('12.30').success, true);
  assert.equal(moneyInputSchema().safeParse('12.345').success, false);
});

test('类型门文案由 label 派生', () => {
  assert.equal(firstIssue(moneyInputSchema('折前单价'), 12.3), '折前单价必须为字符串文本（禁止 number）');
  assert.equal(firstIssue(quantityDtoSchema(), 1.5), '数量必须为字符串文本（禁止 number）');
});

test('负号门文案由 label 派生且逐域钉死', () => {
  assert.equal(firstIssue(moneyInputSchema(), '-1.00'), '金额不能为负');
  assert.equal(firstIssue(moneyInputSchema(), '-0.00'), '金额不能为负');
  assert.equal(firstIssue(nonNegativeQuantityInputSchema('库存下限'), '-1.00'), '库存下限不能为负');
  assert.equal(firstIssue(positiveQuantityInputSchema(), '-1.00'), '数量不能为负');
  assert.equal(firstIssue(discountRateInputSchema(), '-1'), '折扣率不能为负');
  assert.equal(firstIssue(discountRateInputSchema(), '-0.00'), '折扣率不能为负');
  assert.equal(firstIssue(taxRateInputSchema(), '-1'), '税率不能为负');
});

test('超位文案由 label 派生且准确指向位数与量级', () => {
  assert.equal(firstIssue(moneyInputSchema(), '12.345'), '金额必须是 ≤2 位小数且在范围内的十进制文本');
  assert.equal(
    firstIssue(nonNegativeQuantityInputSchema('库存下限'), '1.234'),
    '库存下限必须是 ≤2 位小数且在范围内的十进制文本',
  );
  assert.equal(firstIssue(quantityInputSchema('调整数量'), '1.234'), '调整数量必须是 ≤2 位小数且在范围内的十进制文本');
});

test('正数量零门与负号门分离', () => {
  assert.equal(firstIssue(positiveQuantityInputSchema(), '0.00'), '数量须大于 0');
  assert.equal(firstIssue(positiveQuantityInputSchema(), '0'), '数量须大于 0');
});

test('Dto canonical 门绝不归一且金额恒非负', () => {
  assert.equal(firstIssue(moneyDtoSchema(), '12.3'), '金额文本必须是规范的两位小数（如 "12.30"）');
  assert.equal(firstIssue(moneyDtoSchema(), '-1.00'), '金额文本必须是规范的两位小数（如 "12.30"）');
  assert.equal(firstIssue(quantityDtoSchema(), '1.5'), '数量文本必须是规范的两位小数');
  assert.equal(firstIssue(discountRateDtoSchema(), '13.5'), '折扣率文本必须是规范的两位小数（0–100）');
  assert.equal(firstIssue(taxRateDtoSchema(), '13.5'), '税率文本必须是规范的两位小数（0–100）');
});

test('数量 Dto 有符号（流水冲正方向），负零仍拒', () => {
  assert.equal(quantityDtoSchema().safeParse('-1.50').success, true);
  assert.equal(quantityDtoSchema().safeParse('-0.00').success, false);
});
