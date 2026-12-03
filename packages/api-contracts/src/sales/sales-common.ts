import { z } from 'zod';
import { cmpDecimal, isMoneyError } from '@butler/money-kernel';
import { PageQuerySchema } from '../core/pagination.js';
import { dateStringSchema } from '../core/date-field.js';
import { discountRateDtoSchema, discountRateInputSchema, moneyDtoSchema, moneyInputSchema, positiveQuantityInputSchema, quantityDtoSchema, taxRateDtoSchema, taxRateInputSchema } from '../core/money-field.js';
import { idField, optionalIdField } from '../core/number-field.js';
import { nullableTextField, requiredTextField, searchKeyword } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';

// 销售域公共件单文件（原 constants / settlement / sales-common / sales-query-base / sale-item 五件合一）：枚举与常量 → 共享单据件 → 明细行三区，依赖单向排列；仅 sales.ts 与 sale-return.ts 消费，禁止反向导入两域文件（防循环导入）。
// 命名宪法：Sales 复数=销售单域专有（SalesCreateSchema 等）；Sale 单数前缀=跨销售/退货两单据的行级共享件（SaleItemDto、SaleLastPrice 等）；saleDoc 前缀=单据级共享件（SaleDocIdSchema、saleDocListBaseQuerySchema 等）；无前缀=域级常量件（SETTLEMENT、ORDER_ITEMS_MAX 等）。

// ---------------- 枚举与常量 ----------------

export const SALE_DOC_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type SaleDocStatus = (typeof SALE_DOC_STATUS)[keyof typeof SALE_DOC_STATUS];

export const saleDocStatusSchema = z.enum([
  SALE_DOC_STATUS.COMPLETED,
  SALE_DOC_STATUS.CANCELLED,
]);

// 结算方式是销售/退货单共用的 wire 枚举，物理上归销售域（钱的口径在这里定义）——单一来源，避免同一个 'cash' | 'credit' 在多个文件里各写一份。
export const SETTLEMENT = {
  CASH: 'cash',
  CREDIT: 'credit',
} as const;

export type Settlement = z.infer<ReturnType<typeof settlementSchema>>;

// 结算方式（销售/退货单上的成交方式标记；默认现结）：标记是事实，可编辑纠错，不随其他单据变化；工厂函数风格对齐 moneyInputSchema（调用处 settlementSchema()）。
export const settlementSchema = () => z.enum([SETTLEMENT.CASH, SETTLEMENT.CREDIT]);

export const SETTLEMENT_NAMES: Record<Settlement, string> = {
  cash: '现结',
  credit: '赊账',
};

// 单据明细行数上限（销售/退货共用）：不是业务规定，而是补「无上限」的洞——此前数组只有 .min(1)，2MB body 允许塞几千行，服务端逐行 insert + 逐商品取库存行锁最终撞 statement_timeout(30s) 或请求超时(45s) 整单回滚，用户只看到「系统繁忙」；500 的依据：正常单据 <20 行、留两个数量级余量，千行级属 Excel 导入场景。
export const ORDER_ITEMS_MAX = 500;

// 默认税率 0.00 = 默认不加收、默认折扣率 100.00 = 默认无折扣（业务策略，不是金额规则；canonical 两位文本）
export const TAX_RATE_DEFAULT_TEXT = '0.00';
export const DISCOUNT_RATE_DEFAULT_TEXT = '100.00';

// ---------------- 共享单据件 ----------------

export const SaleDocIdSchema = z.object({ id: idField() });
export type SaleDocIdDto = z.infer<typeof SaleDocIdSchema>;

export const SaleDocDetailQuerySchema = SaleDocIdSchema.extend({
  keyword: searchKeyword(),
});
export type SaleDocDetailQueryDto = z.infer<typeof SaleDocDetailQuerySchema>;

export const NamedRefDtoSchema = z.object({ id: idField(), name: z.string() });
export type NamedRefDto = z.infer<typeof NamedRefDtoSchema>;

export function saleDocListBaseQuerySchema() {
  return PageQuerySchema.extend({
    keyword: searchKeyword(),
    dateFrom: dateStringSchema.optional(),
    dateTo: dateStringSchema.optional(),
    hideCancelled: z.boolean().optional(),
    customerId: optionalIdField(),
  });
}

// ---------------- 明细行 ----------------

export const SaleItemDtoSchema = z.object({
  id: idField(),
  productId: idField().nullable(),
  productName: z.string(),
  productCode: z.string().nullable(),
  brand: z.string().nullable(),
  spec: z.string().nullable(),
  unitName: z.string(),
  qty: quantityDtoSchema(),
  preDiscountUnitPrice: moneyDtoSchema(),
  finalUnitPrice: moneyDtoSchema(),
  discountRate: discountRateDtoSchema(),
  lineAmount: moneyDtoSchema(),
  taxRate: taxRateDtoSchema(),
  taxAmount: moneyDtoSchema(),
  remark: z.string().nullable(),
  searchMatched: z.boolean(),
});

export type SaleItemDto = z.infer<typeof SaleItemDtoSchema>;

export const SALE_ITEM_KIND = {
  STANDARD: 'standard',
  CUSTOM: 'custom',
} as const;

export type SaleItemKind = (typeof SALE_ITEM_KIND)[keyof typeof SALE_ITEM_KIND];

const saleItemCommonFields = {
  qty: positiveQuantityInputSchema(),
  preDiscountUnitPrice: moneyInputSchema('折前单价必须是数字'),
  finalUnitPrice: moneyInputSchema('折后单价必须是数字'),
  discountRate: discountRateInputSchema().default(DISCOUNT_RATE_DEFAULT_TEXT),
  taxRate: taxRateInputSchema().default(TAX_RATE_DEFAULT_TEXT),
  remark: nullableTextField('备注', TEXT_LIMITS.remark).default(null),
};

export const FINAL_PRICE_ABOVE_PRE_MESSAGE = '折后单价不能高于折前单价';

function checkFinalNotAbovePre(
  item: { preDiscountUnitPrice: string; finalUnitPrice: string },
  ctx: z.RefinementCtx,
): void {
  try {
    if (cmpDecimal(item.finalUnitPrice, item.preDiscountUnitPrice) > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['finalUnitPrice'],
        message: FINAL_PRICE_ABOVE_PRE_MESSAGE,
      });
    }
  } catch (error) {
    if (!isMoneyError(error)) throw error;
  }
}

export const StandardSaleItemInputSchema = z
  .strictObject({
    kind: z.literal(SALE_ITEM_KIND.STANDARD),
    productId: idField(),
    ...saleItemCommonFields,
  })
  .superRefine(checkFinalNotAbovePre);

export type StandardSaleItemInput = z.infer<typeof StandardSaleItemInputSchema>;

export const CustomSaleItemInputSchema = z
  .strictObject({
    kind: z.literal(SALE_ITEM_KIND.CUSTOM),
    name: requiredTextField('名称', TEXT_LIMITS.productName, {
      minMessage: '自定义商品需填写名称',
    }),
    unit: requiredTextField('单位', TEXT_LIMITS.unitName, {
      minMessage: '自定义商品需填写单位',
    }),
    spec: nullableTextField('规格', TEXT_LIMITS.spec).default(null),
    ...saleItemCommonFields,
  })
  .superRefine(checkFinalNotAbovePre);

export type CustomSaleItemInput = z.infer<typeof CustomSaleItemInputSchema>;

export const SaleItemInputSchema = z.discriminatedUnion(
  'kind',
  [StandardSaleItemInputSchema, CustomSaleItemInputSchema],
  { error: '商品行类型须为标准品或自定义商品' },
);

export type SaleItemInput = z.infer<typeof SaleItemInputSchema>;

export const saleItemsArraySchema = (minMessage: string) =>
  z
    .array(SaleItemInputSchema)
    .min(1, minMessage)
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`);
