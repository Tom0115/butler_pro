import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { quantityDtoSchema, quantitySchema } from '../core/money.js';
import { nullableTextField } from '../core/text-field.js';
import { idField } from '../core/number-field.js';

// ---------------- 报损报溢（库存调整，3.3） ----------------

/** 报损报溢原因（3.3 封闭集合；额外说明走 remark，值即中文标签） */
export const INVENTORY_ADJUST_REASONS = {
  DAMAGE: '破损',
  EXPIRED: '过期',
  GIFT: '赠品',
  THEFT: '失窃',
  OTHER: '其他',
} as const;

export type InventoryAdjustReason =
  (typeof INVENTORY_ADJUST_REASONS)[keyof typeof INVENTORY_ADJUST_REASONS];

export const INVENTORY_ADJUST_REASON_OPTIONS = Object.values(INVENTORY_ADJUST_REASONS).map(
  (label) => ({ value: label, label }),
);

// 报损报溢（库存调整）：管理员手工 ± 数量 + 原因 + 备注，adjust 流水留痕（B1 唯一入口）；changeQty 带符号——负 = 报损 / 正 = 报溢（允许负库存，见 C2：负数即待补录入库信号）；不设调整单表（5.3），原因与说明由服务端合并写入流水 remark。
export const InventoryAdjustCreateSchema = z.object({
  /** 幂等键（客户端每次“提交意图”一个 UUID，重试复用、成功后换新；轻量幂等去重） */
  idempotencyKey: z.string().uuid('缺少幂等键'),
  productId: idField(),
  changeQty: quantitySchema('调整数量必须是数字').refine((v) => !/^-?0+(\.0+)?$/.test(v), '调整数量不能为 0'),
  reason: z.enum(
    Object.values(INVENTORY_ADJUST_REASONS) as [InventoryAdjustReason, ...InventoryAdjustReason[]],
  ),
  remark: nullableTextField('备注', 200).default(null),
});
export type InventoryAdjustCreateDto = z.infer<typeof InventoryAdjustCreateSchema>;

export const inventoryAdjustContracts = {
  adjustCreate: defineEndpoint('POST', '/inventory/adjust/create', {
    body: InventoryAdjustCreateSchema,
    response: z.object({ afterQty: quantityDtoSchema() }),
  }),
};
