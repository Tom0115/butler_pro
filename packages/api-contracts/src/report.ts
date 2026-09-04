import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';
import { dateString } from './endpoint.js';
import { moneyDtoSchema, quantityDtoSchema, signedMoneyDtoSchema } from './money-schema.js';

// ---------------------------------------------------------------------------
// 报表契约（REQUIREMENTS 3.6 / A1/A2/A4/A5）：
// - 进销存汇总（时间段 × 商品）：期初/采购入库/销售出库/退货/调整盘盈亏/期末；
//   金额按商品当前均价估值（v1 口径，A2）
// - 销售报表（日/商品/客户/支付方式）：单数/销售额/成本/毛利（成本毛利仅 report.profit，A5）
// - 采购报表（时间段 × 供应商）：单数/订购金额/入库金额
// 日期入参均为 YYYY-MM-DD，含当天（end 以 < end+1day 计算）。
// 金额/数量 wire 格式 = canonical 十进制文本（9.10 string 模式）；
// 聚合派生列（净额/毛利/余额）用带符号工厂，业务保证非负的单据金额用非负工厂。
// ---------------------------------------------------------------------------

export const InventorySummaryRowSchema = z.object({
  productId: z.number(),
  productCode: z.string(),
  productName: z.string(),
  unitName: z.string().nullable(),
  openingQty: quantityDtoSchema(),
  openingAmount: moneyDtoSchema(),
  purchaseIn: quantityDtoSchema(),
  saleOut: quantityDtoSchema(),
  returnNet: quantityDtoSchema(),
  adjustNet: quantityDtoSchema(), // 负 = 盘亏/报损为主
  closingQty: quantityDtoSchema(),
  closingAmount: moneyDtoSchema(),
});

export type InventorySummaryRow = z.infer<typeof InventorySummaryRowSchema>;

export const SalesReportRowSchema = z.object({
  key: z.string(), // 日期 / 商品 / 客户 / 支付方式
  orderCount: z.number(),
  salesAmount: moneyDtoSchema(),
  /** 销售成本（report.profit 角色可见，否则 null） */
  costAmount: moneyDtoSchema().nullable(),
  /** 毛利 = 销售额 − 成本（A5），可为负 */
  grossProfit: signedMoneyDtoSchema().nullable(),
});

export type SalesReportRow = z.infer<typeof SalesReportRowSchema>;

export const PurchaseReportRowSchema = z.object({
  supplierId: z.number(),
  supplierName: z.string(),
  orderCount: z.number(),
  orderAmount: moneyDtoSchema(),
  /** 已入库批次金额（normal 批次，含运费） */
  receiptAmount: moneyDtoSchema(),
});

export type PurchaseReportRow = z.infer<typeof PurchaseReportRowSchema>;

export const RangeQuerySchema = z.object({
  startDate: dateString,
  endDate: dateString,
});
export type RangeQuery = z.infer<typeof RangeQuerySchema>;

export const InventorySummaryQuerySchema = RangeQuerySchema.extend({
  categoryId: z.number().int().optional(),
});
export type InventorySummaryQuery = z.infer<typeof InventorySummaryQuerySchema>;

export const SalesReportQuerySchema = RangeQuerySchema.extend({
  groupBy: z.enum(['day', 'product', 'customer', 'paymentMethod']),
});
export type SalesReportQueryDto = z.infer<typeof SalesReportQuerySchema>;

export const reportContracts = {
  /** 进销存汇总（时间段 × 商品，全量不分页，前端本地分页） */
  inventorySummary: defineEndpoint('POST', '/report/inventory-summary', {
    body: InventorySummaryQuerySchema,
    response: z.object({ list: z.array(InventorySummaryRowSchema) }),
  }),
  /** 销售报表：groupBy = day / product / customer / paymentMethod */
  salesReport: defineEndpoint('POST', '/report/sales', {
    body: SalesReportQuerySchema,
    response: z.object({ list: z.array(SalesReportRowSchema) }),
  }),
  /** 采购报表：时间段 × 供应商 */
  purchaseReport: defineEndpoint('POST', '/report/purchase', {
    body: RangeQuerySchema,
    response: z.object({ list: z.array(PurchaseReportRowSchema) }),
  }),
  /** 仪表盘（3.7）：指标卡 + 待办 + 趋势 + 最新单 */
  dashboard: defineEndpoint('POST', '/report/dashboard', {
    body: z.object({}).optional(),
    response: z.object({
      todaySales: moneyDtoSchema(),
      todayProfit: signedMoneyDtoSchema().nullable(), // 毛利可为负
      todayOrderCount: z.number(),
      monthSales: moneyDtoSchema(),
      monthProfit: signedMoneyDtoSchema().nullable(),
      purchaseToday: moneyDtoSchema(),
      pendingDeliveryCount: z.number(),
      warningCount: z.number(),
      overduePoCount: z.number(),
      receivableTotal: signedMoneyDtoSchema(), // 含预付冲减，可为负
      payableTotal: signedMoneyDtoSchema(),
      trend30d: z.array(z.object({ date: z.string(), amount: moneyDtoSchema() })),
      latestOrders: z.array(
        z.object({
          id: z.number(),
          orderNo: z.string(),
          customerName: z.string().nullable(),
          totalAmount: moneyDtoSchema(),
          createdAt: z.string(),
        }),
      ),
    }),
  }),
};
