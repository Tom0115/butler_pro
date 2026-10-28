import { z } from 'zod';
import { defineEndpoint, PageQuerySchema } from '../core/endpoint.js';
import { dateString, refineDateWindow } from '../core/date-field.js';
import { moneyDtoSchema, signedMoneyDtoSchema } from '../core/money.js';
import { idField } from '../core/number-field.js';

// ---------------- 客户对账单（期间对账工作台 + 打印票样） ----------------

export const FundStatementQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    customerId: idField(),
    dateFrom: dateString,
    dateTo: dateString,
    /** 显示明细：单据行返回商品明细行（管家婆式"显示明细"勾选） */
    includeItems: z.boolean().default(false),
  }),
  'dateFrom',
  'dateTo',
);
export type FundStatementQuery = z.infer<typeof FundStatementQuerySchema>;

/** 商品明细行（显示明细勾选时随单据行返回；退货行数量/金额为负）
 *  坑 64（可负字段误配非负 canonical 校验）：qty 与 amount 都必须带符号——
 *  退货行由服务端 `neg(...)` 输出负值，非负 DTO 会让整张对账单在前端 parse 失败。 */
export const FundStatementItemSchema = z.object({
  productName: z.string(),
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  qty: signedMoneyDtoSchema(),
  price: moneyDtoSchema(),
  /** 行价税合计（与应收/退款同口径；退货行负） */
  amount: signedMoneyDtoSchema(),
});
export type FundStatementItem = z.infer<typeof FundStatementItemSchema>;

/** 对账单单据级行（期初欠款不单列——并入期初余额，由前端固定首行渲染） */
export const FundStatementRowSchema = z.object({
  date: z.string(),
  kind: z.enum(['sale', 'saleReturn', 'payment']),
  refNo: z.string(),
  /** 摘要（收款式："现金收款（含优惠 17.60）"；打印票样用） */
  abstract: z.string(),
  /** 应收金额：销售 = 价税合计应收 / 退货 = 退款金额 / 收款 = 0 */
  receivable: moneyDtoSchema(),
  /** 实收金额：收款单实收（不含优惠）/ 其他 = 0；**负收款（退款）时为负** */
  received: signedMoneyDtoSchema(),
  /** 优惠金额：收款单减免 / 其他 = 0 */
  writeOff: moneyDtoSchema(),
  /** 欠款增量：销售 + / 退货 − / 收款(含优惠) − */
  amount: signedMoneyDtoSchema(),
  /** 逐笔递推余额 */
  balance: signedMoneyDtoSchema(),
  refId: z.number(),
  /** 商品明细行（includeItems 且单据行返回；期初/收款行无） */
  items: z.array(FundStatementItemSchema).optional(),
});
export type FundStatementRow = z.infer<typeof FundStatementRowSchema>;

/** 客户对账单（2026-10-15）：期初 = 窗前全部流水 + 窗内期初欠款并入；
 *  期末 = 期初 + 赊账 − 退货 − 收款 − 优惠；分项小计非负（全窗口径，非当前页）；
 *  rows 为当前页单据行（分页切片），total = 单据行总数 */
export const FundStatementDtoSchema = z.object({
  customerId: idField(),
  customerName: z.string(),
  dateFrom: z.string(),
  dateTo: z.string(),
  openingBalance: signedMoneyDtoSchema(),
  totalSale: moneyDtoSchema(),
  totalReturn: moneyDtoSchema(),
  /** 实收合计：含负收款（退款）可能为负 */
  totalPay: signedMoneyDtoSchema(),
  totalWriteOff: moneyDtoSchema(),
  closingBalance: signedMoneyDtoSchema(),
  total: z.number(),
  rows: z.array(FundStatementRowSchema),
});

export type FundStatementDto = z.infer<typeof FundStatementDtoSchema>;

// ---------------- 端点 ----------------

export const statementContracts = {
    customerStatement: defineEndpoint('POST', '/fund/customer-statement', {
      body: FundStatementQuerySchema,
      response: FundStatementDtoSchema,
    }),
};
