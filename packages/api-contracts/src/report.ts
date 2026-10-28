import { z } from 'zod';
import { defineEndpoint } from './core/endpoint.js';
import { dateString, refineDateWindow } from './core/date-field.js';
import { moneyDtoSchema, quantityDtoSchema } from './core/money.js';
import { idField, optionalIdField } from './core/number-field.js';

// ---------------------------------------------------------------------------
// 报表契约（REQUIREMENTS 3.6 / A1）：
// - 库存变动汇总（时间段 × 商品，纯数量口径）：期初/采购入库/销售出库/退货净/调整盘盈亏/
//   期末（采购入库数量列必在——purchase_in 流水不进报表则期末恒等式破，必联动机口）
// - 销售报表（日/商品/客户）：单数/销售额/其中税额（无成本/毛利/支付方式维度）
// 日期入参均为 YYYY-MM-DD，含当天（end 以 < end+1day 计算）。
// 金额/数量 wire 格式 = canonical 十进制文本（money.md string 模式）。
// ---------------------------------------------------------------------------

export const InventorySummaryRowSchema = z.object({
  productId: idField(),
  productCode: z.string(),
  productName: z.string(),
  unitName: z.string().nullable(),
  openingQty: quantityDtoSchema(),
  /** 采购入库（2026-10-13 采购域最小回归）：purchase_in 流水带符号合计（恒正数展示） */
  purchaseIn: quantityDtoSchema(),
  saleOut: quantityDtoSchema(),
  returnNet: quantityDtoSchema(),
  adjustNet: quantityDtoSchema(), // 负 = 盘亏/报损为主
  closingQty: quantityDtoSchema(),
});

export type InventorySummaryRow = z.infer<typeof InventorySummaryRowSchema>;

export const SalesReportRowSchema = z.object({
  key: z.string(), // 日期 / 商品 / 客户
  /** 单数：day/customer = 单据数；product = 含该商品的不同单数（2026-10-22 起不再等于明细行数） */
  orderCount: z.number(),
  /** 销售额 = 不含税净额，与详情页开票参考（invoiceReference）同源：
   *  整单优惠按行价税占比摊到行、行内倒挤。任何维度都恒等于「净额 + 税额 = 应收」。 */
  salesAmount: moneyDtoSchema(),
  /** 其中税额 = 应收中含的税（与销售额同源，优惠摊薄后口径；无税单为 0） */
  taxAmount: moneyDtoSchema(),
});

export type SalesReportRow = z.infer<typeof SalesReportRowSchema>;

export const RangeQuerySchema = refineDateWindow(
  z.object({
    startDate: dateString,
    endDate: dateString,
  }),
  'startDate',
  'endDate',
);
export type RangeQuery = z.infer<typeof RangeQuerySchema>;

export const InventorySummaryQuerySchema = RangeQuerySchema.extend({
  categoryId: optionalIdField(),
});
export type InventorySummaryQuery = z.infer<typeof InventorySummaryQuerySchema>;

export const SalesReportQuerySchema = RangeQuerySchema.extend({
  groupBy: z.enum(['day', 'product', 'customer']),
});
export type SalesReportQueryDto = z.infer<typeof SalesReportQuerySchema>;

export const reportContracts = {
  /** 库存变动汇总（时间段 × 商品，全量不分页，前端本地分页；纯数量口径） */
  inventorySummary: defineEndpoint('POST', '/report/inventory-summary', {
    body: InventorySummaryQuerySchema,
    response: z.object({ list: z.array(InventorySummaryRowSchema) }),
  }),
  /** 销售报表：groupBy = day / product / customer */
  salesReport: defineEndpoint('POST', '/report/sales', {
    body: SalesReportQuerySchema,
    response: z.object({ list: z.array(SalesReportRowSchema) }),
  }),
  /** 仪表盘（3.7）：指标卡 + 待办 + 趋势 + 最新单 */
  dashboard: defineEndpoint('POST', '/report/dashboard', {
    body: z.object({}).optional(),
    response: z.object({
      /** 今日销售 = 应收口径（含税净额 Σtotal_amount，钱视角） */
      todaySales: moneyDtoSchema(),
      todayOrderCount: z.number(),
      /** 本月销售 = 应收口径（含税净额），同 todaySales */
      monthSales: moneyDtoSchema(),
      warningCount: z.number(),
      trend30d: z.array(z.object({ date: z.string(), amount: moneyDtoSchema() })),
      latestOrders: z.array(
        z.object({
          id: idField(),
          orderNo: z.string(),
          customerName: z.string().nullable(),
          totalAmount: moneyDtoSchema(),
          createdAt: z.string(),
        }),
      ),
    }),
  }),
};
