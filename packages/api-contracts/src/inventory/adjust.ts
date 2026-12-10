import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { nonZeroQuantityInputSchema, quantityDtoSchema } from '../core/money-field.js';
import { nullableTextField } from '../core/text-field.js';
import { idField } from '../core/number-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';

// ---------------- 报损报溢（库存调整，3.3） ----------------

export const INVENTORY_ADJUST_REASONS = {
  DAMAGE: '破损',
  EXPIRED: '过期',
  GIFT: '赠品',
  THEFT: '失窃',
  OTHER: '其他',
} as const;

export type InventoryAdjustReason =
  (typeof INVENTORY_ADJUST_REASONS)[keyof typeof INVENTORY_ADJUST_REASONS];

export const INVENTORY_ADJUST_DIRECTIONS = {
  LOSS: '报损',
  SURPLUS: '报溢',
} as const;

export type InventoryAdjustDirection =
  (typeof INVENTORY_ADJUST_DIRECTIONS)[keyof typeof INVENTORY_ADJUST_DIRECTIONS];

export const INVENTORY_ADJUST_REASON_OPTIONS = Object.values(INVENTORY_ADJUST_REASONS).map(
  (label) => ({ value: label, label }),
);

export function composeAdjustRecordRemark(
  direction: InventoryAdjustDirection,
  reason: InventoryAdjustReason,
  userRemark: string | null,
): string {
  return `${direction}（${reason}）${userRemark ? `：${userRemark}` : ''}`;
}

const ADJUST_REMARK_PREFIX_MAX = Math.max(
  ...Object.values(INVENTORY_ADJUST_DIRECTIONS).flatMap((direction) =>
    Object.values(INVENTORY_ADJUST_REASONS).map((reason) => `${direction}（${reason}）：`.length),
  ),
);

export const INVENTORY_ADJUST_REMARK_MAX = TEXT_LIMITS.remark - ADJUST_REMARK_PREFIX_MAX;

export const InventoryAdjustCreateSchema = z.strictObject({
  productId: idField(),
  changeQty: nonZeroQuantityInputSchema('调整数量'),
  reason: z.enum(
    Object.values(INVENTORY_ADJUST_REASONS) as [InventoryAdjustReason, ...InventoryAdjustReason[]],
  ),
  remark: nullableTextField('备注', INVENTORY_ADJUST_REMARK_MAX).default(null),
});
export type InventoryAdjustCreateDto = z.infer<typeof InventoryAdjustCreateSchema>;

export const inventoryAdjustContracts = {
  adjustCreate: defineEndpoint('POST', '/inventory/adjust/create', {
    body: InventoryAdjustCreateSchema,
    response: z.object({ afterQty: quantityDtoSchema() }),
  }),
};
