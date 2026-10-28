import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './core/endpoint.js';
import { dateString, refineDateWindow } from './core/date-field.js';
import { moneyDtoSchema, moneySchema } from './core/money.js';
import { nullableTextField, searchKeyword } from './core/text-field.js';
import { ORDER_ITEMS_MAX } from './core/constants.js';
import { idField, versionField } from './core/number-field.js';

// ---------------------------------------------------------------------------
// 采购进货域契约（REQUIREMENTS 3.4 / 5.8）
// 进货单 = 开单即入库（销售"开单即出库"的镜像）：提交 = purchase_in 流水入库，一个时刻；
// 两态 completed/cancelled（无草稿无在途）；未作废随时可编辑（冲正重出，B6/B3 同构销售）。
// 结算在系统外：进货单只记"进了什么货、成本多少"的事实，钱在系统外付——无应付/账期。
// 供应商不建档：单头 supplier_name 自由文本快照（可空），无供应商表。
// 进货价为纯事实台账：不回写商品档案 purchase_price（档案价保持纯人工）；
// 录价参考走 last-price 端点查"最近进货价"事实。
// ---------------------------------------------------------------------------

export const PURCHASE_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type PurchaseStatus = (typeof PURCHASE_STATUS)[keyof typeof PURCHASE_STATUS];

export const PURCHASE_STATUS_NAMES: Record<PurchaseStatus, string> = {
  completed: '已入库',
  cancelled: '已作废',
};

// ---------------- DTO ----------------

export const PurchaseItemDtoSchema = z.object({
  id: idField(),
  productId: idField(),
  /** 商品身份快照五列（行创建时点定格，档案改名不回填——对齐销售明细 2026-10-06 定稿） */
  productName: z.string(),
  productCode: z.string().nullable(),
  brandName: z.string().nullable(),
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  qty: moneyDtoSchema(),
  unitPrice: moneyDtoSchema(),
  /** 行金额 = round2(qty × unitPrice)，服务端算落库（铁律 9） */
  amount: moneyDtoSchema(),
});

export type PurchaseItemDto = z.infer<typeof PurchaseItemDtoSchema>;

export const PurchaseDtoSchema = z.object({
  id: idField(),
  orderNo: z.string(),
  /** 供应商文本快照（不建档；null = 未填） */
  supplierName: z.string().nullable(),
  status: z.enum([PURCHASE_STATUS.COMPLETED, PURCHASE_STATUS.CANCELLED]),
  /** 进货金额 = Σ行金额，服务端算（铁律 9） */
  totalAmount: moneyDtoSchema(),
  purchaseDate: z.string(),
  cancelReason: z.string().nullable(),
  remark: z.string().nullable(),
  creatorName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** 并发令牌（2026-10-21）：编辑时原样回传，服务端 CAS 比较 */
  version: versionField(),
  canEdit: z.boolean(),
  canCancel: z.boolean(),
  items: z.array(PurchaseItemDtoSchema).optional(), // 仅详情返回（已知坑⑩）
});

export type PurchaseDto = z.infer<typeof PurchaseDtoSchema>;

// ---------------- 输入 ----------------

export const PurchaseListQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    /** 关键词：单号/供应商名称 contains */
    keyword: searchKeyword(),
    /** 进货日期窗口（YYYY-MM-DD 闭区间；空 = 不限）——按月对账拉清单 */
    dateFrom: dateString.optional(),
    dateTo: dateString.optional(),
    /** 隐藏已作废单据（默认视图态，不计入筛选徽标） */
    hideCancelled: z.boolean().optional(),
  }),
  'dateFrom',
  'dateTo',
);
export type PurchaseListQuery = z.infer<typeof PurchaseListQuerySchema>;

export const PurchaseItemInputSchema = z.object({
  productId: idField(),
  qty: moneySchema('数量必须是数字').refine((v) => Number(v) > 0, '数量须大于 0'),
  /** 进货单价（事实记录，可为 0 = 赠品/代购无价场景） */
  unitPrice: moneySchema('进货单价必须是数字'),
});
export type PurchaseItemInput = z.infer<typeof PurchaseItemInputSchema>;

export const PurchaseCreateSchema = z.object({
  supplierName: nullableTextField('供应商名', 100).default(null),
  purchaseDate: dateString,
  remark: nullableTextField('备注', 500).default(null),
  items: z
    .array(PurchaseItemInputSchema)
    .min(1, '至少一条进货明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
});
export type PurchaseCreateDto = z.infer<typeof PurchaseCreateSchema>;

/** 编辑：completed 冲正重出（原明细 reverse 扣回 → 新明细 purchase_in 重新入库）。
 *  乐观锁 = version CAS（B3）。
 *  文本字段 .optional() = 差量语义（坑 109）：undefined = 不改动、显式 null = 清空。 */
export const PurchaseUpdateSchema = z.object({
  id: idField(),
  supplierName: nullableTextField('供应商名', 100).optional(),
  purchaseDate: dateString,
  remark: nullableTextField('备注', 500).optional(),
  items: z
    .array(PurchaseItemInputSchema)
    .min(1, '至少一条进货明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  /** 并发令牌（2026-10-21）：详情读到的 version 原样回传 */
  expectedVersion: versionField({ minMessage: '缺少版本信息' }),
});
export type PurchaseUpdateDto = z.infer<typeof PurchaseUpdateSchema>;

export const PurchaseCancelSchema = z.object({
  id: idField(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type PurchaseCancelDto = z.infer<typeof PurchaseCancelSchema>;

export const PurchaseIdSchema = z.object({ id: idField() });
export type PurchaseIdDto = z.infer<typeof PurchaseIdSchema>;

// ---------------- 最近进货价参考（开单录价参考，2026-10-13） ----------------

// 口径：仅 completed 单（作废进货未发生）；取每品最近一行明细（明细行倒序，同单多行
// 取最后一行）。纯事实参考——不回写商品档案（档案价纯人工，用户定稿）。批量 ≤ 50 品。
export const PurchaseLastPriceQuerySchema = z.object({
  productIds: z
    .array(idField())
    .min(1, '请先选择商品')
    .max(50, '一次最多查询 50 个商品的最近进货价'),
});
export type PurchaseLastPriceQuery = z.infer<typeof PurchaseLastPriceQuerySchema>;

export const PurchaseLastPriceItemSchema = z.object({
  productId: idField(),
  /** 进货单价（canonical 两位文本） */
  unitPrice: z.string(),
  /** 进货数量（canonical 两位文本） */
  qty: z.string(),
  /** 业务日期 YYYY-MM-DD */
  purchaseDate: z.string(),
  orderNo: z.string(),
});
export type PurchaseLastPriceItem = z.infer<typeof PurchaseLastPriceItemSchema>;

// ---------------- 端点 ----------------

export const purchaseContracts = {
  purchaseList: defineEndpoint('POST', '/purchase/list', {
    body: PurchaseListQuerySchema,
    response: PageResultSchema(PurchaseDtoSchema).extend({
      /** 表尾合计（当前筛选全量，非当前页）：单数/进货金额 */
      totals: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
    }),
  }),
  purchaseDetail: defineEndpoint('POST', '/purchase/detail', {
    body: PurchaseIdSchema,
    response: PurchaseDtoSchema,
  }),
  /** 开单即入库：提交 = purchase_in 流水入库（B1 单事务） */
  purchaseCreate: defineEndpoint('POST', '/purchase/create', {
    body: PurchaseCreateSchema,
    response: PurchaseDtoSchema,
  }),
  /** 编辑：冲正重出（原明细 reverse 扣回 → 新明细重新入库），乐观锁 B3 */
  purchaseUpdate: defineEndpoint('POST', '/purchase/update', {
    body: PurchaseUpdateSchema,
    response: PurchaseDtoSchema,
  }),
  /** 作废：整单 reverse 回滚库存 */
  purchaseCancel: defineEndpoint('POST', '/purchase/cancel', {
    body: PurchaseCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 最近进货价参考：商品集 → 每品最近一次进货（详见 PurchaseLastPriceQuerySchema 头注释） */
  purchaseLastPrice: defineEndpoint('POST', '/purchase/last-price', {
    body: PurchaseLastPriceQuerySchema,
    response: z.object({ list: z.array(PurchaseLastPriceItemSchema) }),
  }),
};
