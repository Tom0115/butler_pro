import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';
import { INVENTORY_BIZ_TYPE_NAMES } from './product.js';
import { moneyDtoSchema, quantityDtoSchema, quantitySchema, signedMoneyDtoSchema } from './money-schema.js';

// ---------------------------------------------------------------------------
// 库存模块契约（REQUIREMENTS 3.4 / 5.3 / A1/A8）：
// 盘点（A8）：生成时快照账面数；录入实盘；确认时重读最新账面重算差异并调库存
// （stocktake 流水，走 B1），盈亏金额 = Σ(diff × 当时均价)。
// 预警：低于下限标红 / 高于上限标黄。出入库流水只读（A1 可追溯）。
// ---------------------------------------------------------------------------

export const STOCKTAKE_STATUS = {
  DRAFT: 'draft',
  CONFIRMED: 'confirmed',
  CANCELLED: 'cancelled',
} as const;

export type StocktakeStatus = (typeof STOCKTAKE_STATUS)[keyof typeof STOCKTAKE_STATUS];

export const STOCKTAKE_STATUS_NAMES: Record<StocktakeStatus, string> = {
  draft: '录入中',
  confirmed: '已确认',
  cancelled: '已作废',
};

export const StocktakeItemDtoSchema = z.object({
  id: z.number(),
  productId: z.number(),
  productName: z.string(),
  productCode: z.string(),
  unitName: z.string().nullable(),
  bookQty: moneyDtoSchema(),
  actualQty: moneyDtoSchema().nullable(),
  diffQty: quantityDtoSchema().nullable(), // 负 = 盘亏
});

export type StocktakeItemDto = z.infer<typeof StocktakeItemDtoSchema>;

export const StocktakeDtoSchema = z.object({
  id: z.number(),
  stocktakeNo: z.string(),
  status: z.enum(['draft', 'confirmed', 'cancelled']),
  diffAmount: signedMoneyDtoSchema().nullable(), // 负 = 盘亏金额
  remark: z.string().nullable(),
  operatorName: z.string(),
  confirmedByName: z.string().nullable().optional(), // 仅详情返回
  confirmedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  canSave: z.boolean(),
  canConfirm: z.boolean(),
  canCancel: z.boolean(),
  /** 列表专用：盘点商品行数（详情走 items 数组） */
  itemCount: z.number().int().optional(),
  items: z.array(StocktakeItemDtoSchema).optional(), // 仅详情返回（已知坑⑩：共用 DTO 的重字段 optional 化）
});

export type StocktakeDto = z.infer<typeof StocktakeDtoSchema>;

/** 生成盘点单：scope=all 全部启用商品 / categoryId 某分类（连带子分类） */
export const StocktakeCreateSchema = z.object({
  scope: z.enum(['all', 'category']),
  categoryId: z.number().int().optional(),
  remark: z.string().max(500).nullable().default(null),
});
export type StocktakeCreateDto = z.infer<typeof StocktakeCreateSchema>;

export const StocktakeSaveActualSchema = z.object({
  id: z.number().int(),
  items: z
    .array(
      z.object({
        itemId: z.number().int(),
        actualQty: quantitySchema('实盘数必须是数字').refine((v) => Number(v) >= 0, '实盘数不能为负'),
      }),
    )
    .min(1, '没有可保存的实盘数据'),
});
export type StocktakeSaveActualDto = z.infer<typeof StocktakeSaveActualSchema>;

export const StocktakeConfirmSchema = z.object({ id: z.number().int() });
export type StocktakeConfirmDto = z.infer<typeof StocktakeConfirmSchema>;

export const StocktakeCancelSchema = z.object({ id: z.number().int() });
export type StocktakeCancelDto = z.infer<typeof StocktakeCancelSchema>;

export const stocktakeContracts = {
  stocktakeList: defineEndpoint('POST', '/inventory/stocktake/list', {
    body: PageQuerySchema,
    response: PageResultSchema(StocktakeDtoSchema.omit({ items: true })),
  }),
  stocktakeDetail: defineEndpoint('POST', '/inventory/stocktake/detail', {
    body: z.object({ id: z.number().int() }),
    response: StocktakeDtoSchema,
  }),
  stocktakeCreate: defineEndpoint('POST', '/inventory/stocktake/create', {
    body: StocktakeCreateSchema,
    response: z.object({ stocktakeNo: z.string() }),
  }),
  /** 录入/保存实盘数（draft 状态，可多次保存） */
  stocktakeSaveActual: defineEndpoint('POST', '/inventory/stocktake/save-actual', {
    body: StocktakeSaveActualSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 确认：按最新账面重算差异 → 调库存（stocktake 流水）→ 盈亏金额 */
  stocktakeConfirm: defineEndpoint('POST', '/inventory/stocktake/confirm', {
    body: StocktakeConfirmSchema,
    response: z.object({ diffAmount: signedMoneyDtoSchema() }),
  }),
  stocktakeCancel: defineEndpoint('POST', '/inventory/stocktake/cancel', {
    body: StocktakeCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};

// ---------------- 出入库流水 / 库存预警 ----------------

export const InventoryRecordDtoSchema = z.object({
  id: z.number(),
  productCode: z.string(),
  productName: z.string(),
  changeQty: quantityDtoSchema(), // 负 = 出库/退货方向
  afterQty: quantityDtoSchema(),
  bizType: z.string(),
  bizTypeName: z.string(),
  remark: z.string().nullable(),
  operatorName: z.string().nullable(),
  createdAt: z.string(),
});

export type InventoryRecordDto = z.infer<typeof InventoryRecordDtoSchema>;

export const InventoryRecordListQuerySchema = PageQuerySchema.extend({
  productId: z.number().int().optional(),
  bizType: z.string().optional(),
  keyword: z.string().optional(), // 商品名/编码
});
export type InventoryRecordListQuery = z.infer<typeof InventoryRecordListQuerySchema>;

/** 预警行：status low=低于下限（红）/ high=高于上限（黄） */
export const StockWarningDtoSchema = z.object({
  productId: z.number(),
  productCode: z.string(),
  productName: z.string(),
  spec: z.string().nullable(),
  qty: moneyDtoSchema(),
  minStock: moneyDtoSchema(),
  maxStock: moneyDtoSchema().nullable(),
  warningType: z.enum(['low', 'high']),
});

export type StockWarningDto = z.infer<typeof StockWarningDtoSchema>;

export const StockWarningListQuerySchema = z.object({
  type: z.enum(['low', 'high']).optional(),
});
export type StockWarningListQuery = z.infer<typeof StockWarningListQuerySchema>;

export const inventoryContracts = {
  /** 出入库流水（只读，A1 可追溯） */
  recordList: defineEndpoint('POST', '/inventory/records/list', {
    body: InventoryRecordListQuerySchema,
    response: PageResultSchema(InventoryRecordDtoSchema),
  }),
  /** 库存预警清单 */
  warningList: defineEndpoint('POST', '/inventory/warning/list', {
    body: StockWarningListQuerySchema,
    response: z.object({ list: z.array(StockWarningDtoSchema) }),
  }),
};

export { INVENTORY_BIZ_TYPE_NAMES };
