import { z } from 'zod';
import { dateString, defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';
import { SETTLE_METHODS } from './constants.js';
import { moneyDtoSchema, moneySchema } from './money.js';

// ---------------------------------------------------------------------------
// 采购模块契约（REQUIREMENTS 3.2 / 5.1 / 规则 C 组）
// 开单在途不动库存不记账（C1）；货到确认生成入库批次 → 加库存 + 重算均价（A3/A6）
// 更新最近进价/最近入库/默认供应商（C6）；日期输入输出均为 YYYY-MM-DD / YYYY-MM-DD HH:mm:ss
// ---------------------------------------------------------------------------

export const PURCHASE_ORDER_STATUS = {
  IN_TRANSIT: 'in_transit',
  PARTIAL: 'partial',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUS)[keyof typeof PURCHASE_ORDER_STATUS];

export const PURCHASE_ORDER_STATUS_NAMES: Record<PurchaseOrderStatus, string> = {
  in_transit: '在途',
  partial: '部分入库',
  completed: '已入库',
  cancelled: '已取消',
};

/** 单据付款状态（5.1 冗余字段，E5 FIFO 推导缓存） */
export const PURCHASE_PAYMENT_STATUS_NAMES: Record<string, string> = {
  unpaid: '未付',
  partial: '部分付款',
  paid: '已付清',
};

export const PURCHASE_PAYMENT_STATUS_COLOR: Record<string, string> = {
  unpaid: 'red',
  partial: 'orange',
  paid: 'green',
};

export const PURCHASE_RECEIPT_STATUS = {
  NORMAL: 'normal',
  REVERSED: 'reversed',
} as const;

export type PurchaseReceiptStatus = (typeof PURCHASE_RECEIPT_STATUS)[keyof typeof PURCHASE_RECEIPT_STATUS];


/** 金额/数量（两位小数，统一工厂） */
const amount = moneySchema;

// ---------------- DTO ----------------

export const PurchaseOrderItemDtoSchema = z.object({
  id: z.number(),
  productId: z.number(),
  productName: z.string(),
  productCode: z.string(),
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  orderedQty: moneyDtoSchema(),
  unitPrice: moneyDtoSchema(),
  amount: moneyDtoSchema(),
  receivedQty: moneyDtoSchema(),
  remark: z.string().nullable(),
});

export type PurchaseOrderItemDto = z.infer<typeof PurchaseOrderItemDtoSchema>;

export const PurchaseReceiptItemDtoSchema = z.object({
  productId: z.number(),
  productName: z.string(),
  qty: moneyDtoSchema(),
  unitPrice: moneyDtoSchema(),
  amount: moneyDtoSchema(),
});

export type PurchaseReceiptItemDto = z.infer<typeof PurchaseReceiptItemDtoSchema>;

export const PurchaseReceiptDtoSchema = z.object({
  id: z.number(),
  receiptNo: z.string(),
  totalAmount: moneyDtoSchema(),
  freight: moneyDtoSchema(),
  status: z.enum(['normal', 'reversed']),
  operatorName: z.string(),
  remark: z.string().nullable(),
  createdAt: z.string(),
  items: z.array(PurchaseReceiptItemDtoSchema),
});

export type PurchaseReceiptDto = z.infer<typeof PurchaseReceiptDtoSchema>;

export const PurchaseOrderDtoSchema = z.object({
  id: z.number(),
  orderNo: z.string(),
  supplierId: z.number(),
  supplierName: z.string(),
  status: z.enum(['in_transit', 'partial', 'completed', 'cancelled']),
  totalAmount: moneyDtoSchema(),
  freight: moneyDtoSchema(),
  /** 已付金额与付款状态（E5 冗余推导缓存：预付/付款经 FIFO 核销后由服务端刷新） */
  paidAmount: moneyDtoSchema(),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']),
  orderDate: z.string(),
  expectedArrivalDate: z.string().nullable(),
  logisticsNo: z.string().nullable(),
  cancelReason: z.string().nullable(),
  remark: z.string().nullable(),
  creatorName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** 服务端算好的操作位（前端据此显隐按钮） */
  canEdit: z.boolean(),
  canConfirm: z.boolean(),
  canCancel: z.boolean(),
  items: z.array(PurchaseOrderItemDtoSchema).optional(), // 仅详情返回（已知坑⑩）
  /** 入库批次历史（仅 detail 返回） */
  receipts: z.array(PurchaseReceiptDtoSchema).optional(),
});

export type PurchaseOrderDto = z.infer<typeof PurchaseOrderDtoSchema>;

// ---------------- 输入 ----------------

export const PurchaseListQuerySchema = PageQuerySchema.extend({
  status: z.enum(['in_transit', 'partial', 'completed', 'cancelled']).optional(),
  keyword: z.string().optional(), // 单号 / 供应商名
  /** 隐藏已作废单据（未指定 status 时生效） */
  hideCancelled: z.boolean().optional(),
});

export type PurchaseListQuery = z.infer<typeof PurchaseListQuerySchema>;

/** 商品明细视图：当前筛选下按商品汇总（对标智慧记"商品明细"切换视图） */
export const PurchaseItemSummaryQuerySchema = PurchaseListQuerySchema.omit({ page: true, pageSize: true });
export type PurchaseItemSummaryQuery = z.infer<typeof PurchaseItemSummaryQuerySchema>;

export const PurchaseItemSummaryDtoSchema = z.object({
  productId: z.number(),
  code: z.string(),
  name: z.string(),
  spec: z.string().nullable(),
  unitName: z.string(),
  orderedQty: moneyDtoSchema(),
  receivedQty: moneyDtoSchema(),
  amount: moneyDtoSchema(),
});
export type PurchaseItemSummaryDto = z.infer<typeof PurchaseItemSummaryDtoSchema>;

/** 明细行输入（创建/编辑共用；行金额由服务端计算，前端不传） */
export const PurchaseItemInputSchema = z.object({
  productId: z.number().int({ message: '请选择商品' }),
  orderedQty: amount('订购数量必须是数字').refine((v) => Number(v) > 0, '订购数量须大于 0'),
  unitPrice: amount('订购单价必须是数字'),
  remark: z.string().max(200).nullable().default(null),
});

export type PurchaseItemInput = z.infer<typeof PurchaseItemInputSchema>;

const PurchaseSaveBase = z.object({
  supplierId: z.number().int({ message: '请选择供应商' }),
  orderDate: dateString,
  expectedArrivalDate: dateString.nullable().default(null),
  logisticsNo: z.string().max(64).nullable().default(null),
  remark: z.string().max(500).nullable().default(null),
  items: z.array(PurchaseItemInputSchema).min(1, '至少一条采购明细'),
});

/** 开单时顺手登记的付款（3.2 先款后货，如 1688 现款下单）：
 *  记一笔付款流水（FIFO），货未到表现为供应商负余额（预付），货到入库后自动核销本单。 */
export const PurchaseInitialPaymentSchema = z.object({
  amount: moneySchema('付款金额必须是数字').refine((v) => Number(v) > 0, '付款金额须大于 0'),
  paymentMethod: z.enum(SETTLE_METHODS),
  remark: z.string().max(200).nullable().default(null),
});
export type PurchaseInitialPaymentInput = z.infer<typeof PurchaseInitialPaymentSchema>;

export const PurchaseCreateSchema = PurchaseSaveBase.extend({
  initialPayment: PurchaseInitialPaymentSchema.nullable().default(null),
});
export type PurchaseCreateDto = z.infer<typeof PurchaseCreateSchema>;

/** 编辑：乐观锁（B3）——expectedUpdatedAt 与服务端 updated_at 不一致即拒绝 */
export const PurchaseUpdateSchema = PurchaseSaveBase.extend({
  id: z.number().int(),
  expectedUpdatedAt: z.string().min(1, '缺少版本信息'),
});
export type PurchaseUpdateDto = z.infer<typeof PurchaseUpdateSchema>;

export const PurchaseCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: z.string().min(1, '请填写取消原因').max(200),
});
export type PurchaseCancelDto = z.infer<typeof PurchaseCancelSchema>;

/** 货到入库确认行：本次实收数量 + 实收单价（可改，赠品可 0 元） */
export const ConfirmReceiptItemSchema = z.object({
  itemId: z.number().int(),
  receivedQty: amount('实收数量必须是数字').refine((v) => Number(v) > 0, '实收数量须大于 0'),
  unitPrice: amount('实收单价必须是数字'),
});

export const ConfirmReceiptSchema = z.object({
  purchaseOrderId: z.number().int(),
  freight: amount('运费必须是数字').default('0'),
  remark: z.string().max(500).nullable().default(null),
  items: z.array(ConfirmReceiptItemSchema).min(1, '至少一条实收明细'),
});
export type ConfirmReceiptDto = z.infer<typeof ConfirmReceiptSchema>;

/** 免单直入（急用货，管理员）：无采购单直接入库，其余口径与按单入库一致（C5） */
export const DirectInboundSchema = z.object({
  supplierId: z.number().int({ message: '请选择供应商' }),
  freight: amount('运费必须是数字').default('0'),
  remark: z.string().max(500).nullable().default(null),
  items: z
    .array(
      z.object({
        productId: z.number().int({ message: '请选择商品' }),
        qty: amount('入库数量必须是数字').refine((v) => Number(v) > 0, '入库数量须大于 0'),
        unitPrice: amount('实收单价必须是数字'),
      }),
    )
    .min(1, '至少一条入库明细'),
});
export type DirectInboundDto = z.infer<typeof DirectInboundSchema>;

// ---------------- 端点 ----------------

export const PurchaseIdSchema = z.object({ id: z.number().int() });
export type PurchaseIdDto = z.infer<typeof PurchaseIdSchema>;

export const purchaseContracts = {
  purchaseList: defineEndpoint('POST', '/purchase/list', {
    body: PurchaseListQuerySchema,
    response: PageResultSchema(PurchaseOrderDtoSchema.omit({ receipts: true })).extend({
      /** 表尾合计（当前筛选全量金额，非当前页） */
      totals: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
    }),
  }),
  /** 商品明细视图：按商品汇总当前筛选的全部明细 */
  purchaseItemSummary: defineEndpoint('POST', '/purchase/item-summary', {
    body: PurchaseItemSummaryQuerySchema,
    response: z.object({ list: z.array(PurchaseItemSummaryDtoSchema) }),
  }),
  purchaseDetail: defineEndpoint('POST', '/purchase/detail', {
    body: PurchaseIdSchema,
    response: PurchaseOrderDtoSchema,
  }),
  purchaseCreate: defineEndpoint('POST', '/purchase/create', {
    body: PurchaseCreateSchema,
    response: PurchaseOrderDtoSchema,
  }),
  purchaseUpdate: defineEndpoint('POST', '/purchase/update', {
    body: PurchaseUpdateSchema,
    response: PurchaseOrderDtoSchema,
  }),
  purchaseCancel: defineEndpoint('POST', '/purchase/cancel', {
    body: PurchaseCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 货到入库确认：生成入库批次 + 加库存 + 重算均价 + 最近进价联动 */
  confirmReceipt: defineEndpoint('POST', '/purchase/confirm-receipt', {
    body: ConfirmReceiptSchema,
    response: z.object({ receiptNo: z.string() }),
  }),
  /** 免单直入（管理员）：无采购单直接入库 */
  directInbound: defineEndpoint('POST', '/purchase/direct-inbound', {
    body: DirectInboundSchema,
    response: z.object({ receiptNo: z.string() }),
  }),
};

// ---------------------------------------------------------------------------
// 采购退货（3.2 / A7）：开单即生效；成本按当前均价扣、不重算均价；
// 应付冲减由流水推导（M5）。作废（管理员）= 库存反向回滚。
// ---------------------------------------------------------------------------

export const PURCHASE_RETURN_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type PurchaseReturnStatus = (typeof PURCHASE_RETURN_STATUS)[keyof typeof PURCHASE_RETURN_STATUS];

export const PurchaseReturnItemDtoSchema = z.object({
  productId: z.number(),
  productName: z.string(),
  productCode: z.string(),
  qty: moneyDtoSchema(),
  unitPrice: moneyDtoSchema(),
  amount: moneyDtoSchema(),
});

export type PurchaseReturnItemDto = z.infer<typeof PurchaseReturnItemDtoSchema>;

export const PurchaseReturnDtoSchema = z.object({
  id: z.number(),
  returnNo: z.string(),
  supplierId: z.number(),
  supplierName: z.string(),
  purchaseOrderId: z.number().nullable(),
  purchaseOrderNo: z.string().nullable(),
  status: z.enum(['completed', 'cancelled']),
  totalAmount: moneyDtoSchema(),
  remark: z.string().nullable(),
  creatorName: z.string(),
  createdAt: z.string(),
  canCancel: z.boolean(),
  items: z.array(PurchaseReturnItemDtoSchema),
});

export type PurchaseReturnDto = z.infer<typeof PurchaseReturnDtoSchema>;

export const PurchaseReturnListQuerySchema = PageQuerySchema.extend({
  keyword: z.string().optional(), // 退货单号 / 供应商名
});
export type PurchaseReturnListQuery = z.infer<typeof PurchaseReturnListQuerySchema>;

export const PurchaseReturnCreateSchema = z.object({
  supplierId: z.number().int({ message: '请选择供应商' }),
  purchaseOrderId: z.number().int().nullable().default(null),
  remark: z.string().max(500).nullable().default(null),
  items: z
    .array(
      z.object({
        productId: z.number().int({ message: '请选择商品' }),
        qty: amount('退货数量必须是数字').refine((v) => Number(v) > 0, '退货数量须大于 0'),
        unitPrice: amount('退货单价必须是数字'),
      }),
    )
    .min(1, '至少一条退货明细'),
});
export type PurchaseReturnCreateDto = z.infer<typeof PurchaseReturnCreateSchema>;

export const PurchaseReturnCancelSchema = z.object({ id: z.number().int() });
export type PurchaseReturnCancelDto = z.infer<typeof PurchaseReturnCancelSchema>;

export const purchaseReturnContracts = {
  purchaseReturnList: defineEndpoint('POST', '/purchase/return/list', {
    body: PurchaseReturnListQuerySchema,
    response: PageResultSchema(PurchaseReturnDtoSchema),
  }),
  purchaseReturnDetail: defineEndpoint('POST', '/purchase/return/detail', {
    body: PurchaseIdSchema,
    response: PurchaseReturnDtoSchema,
  }),
  purchaseReturnCreate: defineEndpoint('POST', '/purchase/return/create', {
    body: PurchaseReturnCreateSchema,
    response: z.object({ returnNo: z.string() }),
  }),
  /** 作废（管理员）：库存反向回滚（reverse 流水） */
  purchaseReturnCancel: defineEndpoint('POST', '/purchase/return/cancel', {
    body: PurchaseReturnCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
