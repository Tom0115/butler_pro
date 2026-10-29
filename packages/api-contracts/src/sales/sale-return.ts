import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../core/endpoint.js';
import { dateString, refineDateWindow } from '../core/date-field.js';
import {
  discountRateSchema,
  moneyDtoSchema,
  moneySchema,
  taxRateSchema,
  DEFAULT_TAX_RATE,
} from '../core/money.js';
import { settlementSchema } from '../fund/settlement.js';
import { ORDER_ITEMS_MAX } from '../core/constants.js';
import { nullableTextAreaField, nullableTextField, searchKeyword } from '../core/text-field.js';
// 退货单的 id 形态与销售单一致（都是 { id } 信封），复用而不复制——两处各定义一份
// 会在某天只改一处时静默漂移（铁律 94）。方向单一，不构成循环。
import { SalesIdSchema } from './sales.js';
import { idField, nullableIdField, optionalIdField, versionField } from '../core/number-field.js';

const amount = moneySchema;

/** 销售退货单状态（对应 DB enum SaleReturnStatus）：完成/作废两态，常量单一来源 */
export const SALE_RETURN_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type SaleReturnStatus = (typeof SALE_RETURN_STATUS)[keyof typeof SALE_RETURN_STATUS];

export const SALE_RETURN_STATUS_NAMES: Record<SaleReturnStatus, string> = {
  completed: '已完成',
  cancelled: '已作废',
};

// ---------------------------------------------------------------------------
// 销售退货（3.2 / 5.2 / C5；2026-10-10 灵活退货模型定稿）：退货单是完全独立单据，
// 原单关联纯辅助（带数快捷方式，带出后行可删可改可增）——原售/已退余量不再是硬拦截，
// 超出时服务端返回 RETURN_QTY_EXCEEDED 业务码、前端确认后带 confirmOverReturn 重提，
// 放行 + 操作日志留痕"超额退货"（库存/钱两条守恒律不依赖原单：退了就是事实，账跟着
// 事实走）。明细支持自定义行（productId 空 + 手打名称）：只退钱、不产生库存流水，
// 与销售自定义行对称。无单退货不再限管理员（sale.pos 即开）。
// 单事务：标准行回库存（sale_return 流水）。原单不改状态；原单已作废仍硬拦（无业务语义）。
// 金额口径（价税合计，2026-09-26）：退款金额 = Σ行(金额 + 税额)——客户付过税，
// 退回一并退；退回行税率继承原销售行（手选/自定义行默认 0）。
// ---------------------------------------------------------------------------

export const SaleReturnItemDtoSchema = z.object({
  id: idField(),
  /** null = 自定义行（非库存商品，只退钱不动库存） */
  productId: idField().nullable(),
  /** 行名称（标准行快照优先，存量空快照回退当前档案值——服务端解析后输出；自定义行手打名称） */
  productName: z.string(),
  productCode: z.string().nullable(),
  brand: z.string().nullable(),
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  qty: moneyDtoSchema(),
  /** 折后退回单价（= 面价 × 折扣率，最终退回口径；canonical 两位文本） */
  unitPrice: moneyDtoSchema(),
  /** 折扣率存档（0.01–100，默认 100 = 无折扣；计算器结构对齐销售明细） */
  discountRate: z.number(),
  /** 行不含税金额 = round2(qty × unitPrice) */
  amount: moneyDtoSchema(),
  /** 行级税率（从原销售行继承；0 = 不加收） */
  taxRate: z.number(),
  /** 行税额快照 = round2(amount × taxRate/100)，服务端算落库 */
  taxAmount: moneyDtoSchema(),
  /** 行备注（对齐销售明细行备注，可空） */
  remark: z.string().nullable(),
});

export type SaleReturnItemDto = z.infer<typeof SaleReturnItemDtoSchema>;

export const SaleReturnDtoSchema = z.object({
  id: idField(),
  returnNo: z.string(),
  salesOrderId: z.number().nullable(),
  salesOrderNo: z.string().nullable(),
  customerId: idField().nullable(),
  customerName: z.string().nullable(),
  status: z.enum([SALE_RETURN_STATUS.COMPLETED, SALE_RETURN_STATUS.CANCELLED]),
  /** 退款金额合计 = Σ行(金额 + 税额)，价税合计口径（收退款在系统外完成，系统只记金额） */
  returnAmount: moneyDtoSchema(),
  /** 退货日期（业务日期可补录，2026-10-09 对齐销售 saleDate；列表日期窗按此过滤） */
  returnDate: z.string(),
  /** 凭证打印状态（2026-10-09）：打印动作回写（开打印页按意图口径）；作废单不可标记；幂等 */
  printed: z.boolean(),
  remark: z.string().nullable(),
  operatorName: z.string(),
  createdAt: z.string(),
  /** 作废原因（cancelled 单且有值时展示，2026-10-10 理由恢复可选填） */
  cancelReason: z.string().nullable(),
  /** 编辑冲正重出的乐观锁版本（B3，对齐销售单） */
  updatedAt: z.string(),
  /** 并发令牌（2026-10-21，对齐销售单）：编辑时原样回传，服务端 CAS 比较 */
  version: versionField(),
  canCancel: z.boolean(),
  /** 未作废随时可编辑（铁律 10，2026-10-10 对齐销售单） */
  canEdit: z.boolean(),
  /** 结算方式（2026-10-13 资金往来回归）：赊账退货冲减客户往来余额 */
  settlement: settlementSchema(),
  items: z.array(SaleReturnItemDtoSchema),
});

export type SaleReturnDto = z.infer<typeof SaleReturnDtoSchema>;

export const SaleReturnListQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    /** 关键词（整单全文检索，2026-10-10 对齐销售列表：空格分词多词 AND，每词命中
     *  单头（退货单号/客户/原销售单号）或任意明细行（行级 searchText + 商品档案
     *  searchText 含拼音）——同单全词满足，跨词可跨行） */
    keyword: searchKeyword(),
    /** 按原销售单过滤（超退追溯/单据追溯）；缺省 = 全量列表 */
    salesOrderId: optionalIdField(),
    /** 隐藏已作废单据（未指定 status 时生效，默认视图态） */
    hideCancelled: z.boolean().optional(),
    /** 退货日期窗口（YYYY-MM-DD 闭区间；空 = 不限）——业务日期口径，与销售列表对账窗同款 */
    dateFrom: dateString.optional(),
    dateTo: dateString.optional(),
    /** 客户（精确；含停用存量往来） */
    customerId: optionalIdField(),
    /** 经办人（轻端点 /sale/return/operator-options 出选项） */
    operatorId: optionalIdField(),
    /** 按打印状态筛（退货凭证"未打印"清单） */
    printed: z.boolean().optional(),
  }),
  'dateFrom',
  'dateTo',
);
export type SaleReturnListQuery = z.infer<typeof SaleReturnListQuerySchema>;

export const SaleReturnItemInputSchema = z.object({
  /** null = 自定义行（非库存商品：只退钱不动库存，手打名称必填——服务端校验） */
  productId: nullableIdField().default(null),
  /** 自定义行名称（productId 为空时必填，服务端校验；标准行忽略） */
  name: nullableTextField('名称', 100).default(null),
  qty: amount('数量必须是数字').refine((v) => Number(v) > 0, '数量须大于 0'),
  /** 折后退回单价（= 面价 × 折扣率 的计算结果，最终退回口径，可改；开单端计算器联动） */
  unitPrice: amount('单价必须是数字'),
  /** 折扣率存档（0.01–100，默认 100 = 无折扣；面价×折扣率=折后 的计算器结构对齐销售明细） */
  discountRate: discountRateSchema().default(100),
  /** 自定义行单位（可选；标准行忽略） */
  unit: nullableTextField('单位', 20).default(null),
  /** 自定义行规格型号（可选；标准行忽略） */
  spec: nullableTextField('规格', 50).default(null),
  /** 行级税率（自由输入 0–100 两位小数；原单带入的行继承原行；手选/自定义行默认 0 = 不加收） */
  taxRate: taxRateSchema().default(DEFAULT_TAX_RATE),
  /** 行备注（对齐销售明细行备注，可空） */
  remark: nullableTextField('备注', 200).default(null),
});
export type SaleReturnItemInput = z.infer<typeof SaleReturnItemInputSchema>;

export const SaleReturnCreateSchema = z.object({
  salesOrderId: nullableIdField().default(null), // 可空 = 无关联退货（与关联退货同一形态，原单仅是带数快捷方式）
  customerId: nullableIdField().default(null), // 散客退货可为空
  /** 退货日期（业务日期，可补录昨天退的单；开单页默认今天） */
  returnDate: dateString,
  remark: nullableTextAreaField('备注', 500).default(null),
  items: z
    .array(SaleReturnItemInputSchema)
    .min(1, '至少一条退货明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  /** 超退确认：关联原单且超出 可退余量 = 原售量 − 已退量 时，首提被 RETURN_QTY_EXCEEDED
   *  拒回，前端确认后置 true 重提放行（操作日志留痕"超额退货"） */
  confirmOverReturn: z.boolean().default(false),
  /** 结算方式（2026-10-13 资金往来回归）：关联原单时前端带出原单结算（服务端兜底继承），
   *  无关联默认现结；赊账退货冲减客户往来余额 */
  settlement: settlementSchema().default('cash'),
});
export type SaleReturnCreateDto = z.infer<typeof SaleReturnCreateSchema>;

// 作废（2026-10-09 对齐销售单作废定稿：警告确认即执行，原因录入退役——留痕走操作日志）
export const SaleReturnCancelSchema = z.object({
  id: idField(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type SaleReturnCancelDto = z.infer<typeof SaleReturnCancelSchema>;

// 编辑（2026-10-10 对齐销售单：未作废随时可改，保存 = 冲正重出——原标准行 reverse 扣回
// → 新明细 sale_return 回增 → 重算退款金额；printed 复位；乐观锁 = version CAS（B3）。
// 超退确认同 create（编辑的已退量剔除本单自身旧明细，避免"改自己"被旧数量误判超退）
export const SaleReturnUpdateSchema = z.object({
  id: idField(),
  customerId: nullableIdField().default(null),
  /** 退货日期（业务日期，可补录） */
  returnDate: dateString,
  remark: nullableTextAreaField('备注', 500).optional(),
  items: z
    .array(SaleReturnItemInputSchema)
    .min(1, '至少一条退货明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  confirmOverReturn: z.boolean().default(false),
  /** 结算方式（资金往来回归）：编辑可纠错，缺省保持现结（服务端保留已有值优先） */
  settlement: settlementSchema().default('cash'),
  /** 并发令牌（2026-10-21）：详情读到的 version 原样回传 */
  expectedVersion: versionField({ minMessage: '缺少版本信息' }),
});
export type SaleReturnUpdateDto = z.infer<typeof SaleReturnUpdateSchema>;

/** 退货经办人选项（筛选用）：退货单经办人去重——数据来自单据本身，无需系统用户管理权限 */
export const SaleReturnOperatorDtoSchema = z.object({
  id: idField(),
  name: z.string(),
});
export type SaleReturnOperatorDto = z.infer<typeof SaleReturnOperatorDtoSchema>;

export const saleReturnContracts = {
  saleReturnList: defineEndpoint('POST', '/sale/return/list', {
    body: SaleReturnListQuerySchema,
    response: PageResultSchema(SaleReturnDtoSchema).extend({
      /** 表尾合计（当前筛选全量，非当前页）：单数 / 退款金额 */
      totals: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
    }),
  }),
  saleReturnDetail: defineEndpoint('POST', '/sale/return/detail', {
    body: SalesIdSchema,
    response: SaleReturnDtoSchema,
  }),
  saleReturnCreate: defineEndpoint('POST', '/sale/return/create', {
    body: SaleReturnCreateSchema,
    response: z.object({ returnNo: z.string(), id: idField() }),
  }),
  /** 编辑（2026-10-10 对齐销售单）：冲正重出，返回编辑后详情 */
  saleReturnUpdate: defineEndpoint('POST', '/sale/return/update', {
    body: SaleReturnUpdateSchema,
    response: SaleReturnDtoSchema,
  }),
  /** 作废（管理员）：退回库存扣回（reverse 流水） */
  saleReturnCancel: defineEndpoint('POST', '/sale/return/cancel', {
    body: SaleReturnCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 退货经办人选项（筛选用）：退货单经办人去重 */
  saleReturnOperatorOptions: defineEndpoint('POST', '/sale/return/operator-options', {
    response: z.object({ list: z.array(SaleReturnOperatorDtoSchema) }),
  }),
  /** 标记凭证已打印（2026-10-09）：打印动作回写；幂等（重复标记恒 true）；作废单不可标记 */
  saleReturnMarkPrinted: defineEndpoint('POST', '/sale/return/mark-printed', {
    body: SalesIdSchema,
    response: SaleReturnDtoSchema,
  }),
};
