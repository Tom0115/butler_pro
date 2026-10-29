import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../core/endpoint.js';
import { dateString, refineDateWindow } from '../core/date-field.js';
import { moneyDtoSchema, quantityDtoSchema, quantitySchema } from '../core/money.js';
import { nullableTextField } from '../core/text-field.js';
import { STOCKTAKE_SAVE_MAX } from '../core/constants.js';
import { countField, idField, optionalIdField } from '../core/number-field.js';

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
  id: idField(),
  productId: idField(),
  productName: z.string(),
  productCode: z.string(),
  spec: z.string().nullable(), // 规格走商品档案关联（静态属性不快照），详情/打印页辨认商品用
  unitName: z.string().nullable(),
  /** 账面数：数量语义且**可为负**（C2 负库存是合法台账状态——负库存商品生成盘点单时
   *  快照即为负）。坑 64：此处曾误用非负 moneyDtoSchema，详情页 zod parse 直接失败。 */
  bookQty: quantityDtoSchema(),
  /** 实盘数：录入侧强制 ≥ 0（StocktakeSaveActualSchema refine），输出保持非负 */
  actualQty: moneyDtoSchema().nullable(),
  diffQty: quantityDtoSchema().nullable(), // 负 = 盘亏
});

export type StocktakeItemDto = z.infer<typeof StocktakeItemDtoSchema>;

export const StocktakeDtoSchema = z.object({
  id: idField(),
  stocktakeNo: z.string(),
  status: z.enum([STOCKTAKE_STATUS.DRAFT, STOCKTAKE_STATUS.CONFIRMED, STOCKTAKE_STATUS.CANCELLED]),
  remark: z.string().nullable(),
  operatorName: z.string(),
  confirmedByName: z.string().nullable().optional(), // 仅详情返回
  confirmedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  canSave: z.boolean(),
  canConfirm: z.boolean(),
  canCancel: z.boolean(),
  /** 列表专用：盘点商品行数（详情走 items 数组） */
  itemCount: countField('明细条数').optional(),
  items: z.array(StocktakeItemDtoSchema).optional(), // 仅详情返回（已知坑⑩：共用 DTO 的重字段 optional 化）
});

export type StocktakeDto = z.infer<typeof StocktakeDtoSchema>;

/** 生成盘点单：scope=all 全部启用商品 / categoryId 某分类（连带子分类） */
export const StocktakeCreateSchema = z.object({
  scope: z.enum(['all', 'category']),
  categoryId: optionalIdField(),
  remark: nullableTextField('备注', 500).default(null),
});
export type StocktakeCreateDto = z.infer<typeof StocktakeCreateSchema>;

export const StocktakeSaveActualSchema = z.object({
  id: idField(),
  items: z
    .array(
      z.object({
        itemId: idField(),
        actualQty: quantitySchema('实盘数必须是数字').refine((v) => Number(v) >= 0, '实盘数不能为负'),
      }),
    )
    .min(1, '没有可保存的实盘数据')
    .max(STOCKTAKE_SAVE_MAX, `一次最多保存 ${STOCKTAKE_SAVE_MAX} 行实盘，请分批保存`),
});
export type StocktakeSaveActualDto = z.infer<typeof StocktakeSaveActualSchema>;

export const StocktakeConfirmSchema = z.object({ id: idField() });
export type StocktakeConfirmDto = z.infer<typeof StocktakeConfirmSchema>;

export const StocktakeCancelSchema = z.object({ id: idField() });
export type StocktakeCancelDto = z.infer<typeof StocktakeCancelSchema>;

/** 盘点单 id 体（详情查询用，与确认/作废同形） */
export const StocktakeIdSchema = z.object({ id: idField() });
export type StocktakeIdDto = z.infer<typeof StocktakeIdSchema>;

/** 盘点单列表查询（2026-10-12 轻筛选定稿）：创建时间窗口 + 隐藏作废（视图开关——
 *  作废单是查错/审计才看的噪音，checkbox 替代状态下拉，对齐销售列表终版范式）。
 *  不做关键词搜索：月度低频单据年增数十张，翻页即全量（盘点单号是流水号无语义） */
export const StocktakeListQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    /** 创建时间窗口（YYYY-MM-DD 闭区间；空 = 不限） */
    dateFrom: dateString.optional(),
    dateTo: dateString.optional(),
    /** 隐藏已作废盘点单 */
    hideCancelled: z.boolean().optional(),
  }),
  'dateFrom',
  'dateTo',
);
export type StocktakeListQuery = z.infer<typeof StocktakeListQuerySchema>;

export const stocktakeContracts = {
  stocktakeList: defineEndpoint('POST', '/inventory/stocktake/list', {
    body: StocktakeListQuerySchema,
    response: PageResultSchema(StocktakeDtoSchema.omit({ items: true })),
  }),
  stocktakeDetail: defineEndpoint('POST', '/inventory/stocktake/detail', {
    body: StocktakeIdSchema,
    response: StocktakeDtoSchema,
  }),
  stocktakeCreate: defineEndpoint('POST', '/inventory/stocktake/create', {
    body: StocktakeCreateSchema,
    // id 供前端建单直达详情整页（2026-10-12 动线定稿：确认生成即跳 /inventory/stocktake/:id）
    response: z.object({ id: idField(), stocktakeNo: z.string() }),
  }),
  /** 录入/保存实盘数（draft 状态，可多次保存） */
  stocktakeSaveActual: defineEndpoint('POST', '/inventory/stocktake/save-actual', {
    body: StocktakeSaveActualSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 确认：按最新账面重算差异 → 调库存（stocktake 流水） */
  stocktakeConfirm: defineEndpoint('POST', '/inventory/stocktake/confirm', {
    body: StocktakeConfirmSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  stocktakeCancel: defineEndpoint('POST', '/inventory/stocktake/cancel', {
    body: StocktakeCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
