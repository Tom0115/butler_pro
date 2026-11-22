import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { productStatusSchema } from '../product/product.js';
import { quantityDtoSchema } from '../core/money-field.js';
import { searchKeyword } from '../core/text-field.js';
import { idField, optionalIdField } from '../core/number-field.js';

// ---------------- 实时库存（3.3） ----------------

export const STOCK_WARNING = {
  WARNED: 'warned',
  NEGATIVE: 'negative',
  LOW: 'low',
  HIGH: 'high',
  NORMAL: 'normal',
} as const;

export type StockWarning = (typeof STOCK_WARNING)[keyof typeof STOCK_WARNING];

export type StockWarningType =
  | typeof STOCK_WARNING.NEGATIVE
  | typeof STOCK_WARNING.LOW
  | typeof STOCK_WARNING.HIGH;

export const StockListQuerySchema = PageQuerySchema.extend({
  categoryId: optionalIdField(), // 选大类连带子类
  keyword: searchKeyword(), // search_text 多词 AND（名称/编码/规格/品牌/别名/拼音）
  // 预警状态筛选：warned = 预警中（负/低/高三态并集）+ 行内 warningType 三态 + normal（正常或未设阈值，含无库存行按 0 计）
  warning: z
    .enum([
      STOCK_WARNING.WARNED,
      STOCK_WARNING.NEGATIVE,
      STOCK_WARNING.LOW,
      STOCK_WARNING.HIGH,
      STOCK_WARNING.NORMAL,
    ])
    .optional(),
  brandId: optionalIdField(),
  status: productStatusSchema.optional(), // 默认不过滤（停用残货仍需可见可清）
  /** 隐藏零库存行（qty = 0；负库存行不受本项影响恒显示——待补录入库强信号不藏） */
  hideZero: z.boolean().optional(),
});
export type StockListQuery = z.infer<typeof StockListQuerySchema>;

/** 库存预警商品数查询（首页待办提醒用，无筛选入参） */
export const StockWarningCountQuerySchema = z.object({});
export type StockWarningCountQuery = z.infer<typeof StockWarningCountQuerySchema>;

// 实时库存行（一个商品一行）：warningType negative = 负库存（红，待补录入库——负库存放开后是实物已出、账未入的台账信号）/ low = 低于下限（红，该进货）/ high = 高于上限（黄，积压）/ null = 正常或未设阈值
export const StockItemDtoSchema = z.object({
  productId: idField(),
  productCode: z.string(),
  productName: z.string(),
  spec: z.string().nullable(),
  brandName: z.string().nullable(),
  categoryName: z.string().nullable(),
  unitName: z.string().nullable(),
  status: productStatusSchema,
  qty: quantityDtoSchema(),
  minStock: quantityDtoSchema().nullable(),
  maxStock: quantityDtoSchema().nullable(),
  warningType: z
    .enum([STOCK_WARNING.NEGATIVE, STOCK_WARNING.LOW, STOCK_WARNING.HIGH])
    .nullable(),
});
export type StockItemDto = z.infer<typeof StockItemDtoSchema>;

// ---------------- 端点 ----------------

export const stockContracts = {
    /** 实时库存（商品 × 库存一行一条，含预警状态） */
    stockList: defineEndpoint('POST', '/inventory/stock/list', {
      body: StockListQuerySchema,
      response: PageResultSchema(StockItemDtoSchema).extend({
        /** 顶部汇总条：当前筛选下库存总数量 */
        totals: z.object({ totalQty: quantityDtoSchema() }),
      }),
    }),
    /** 库存预警商品数（首页待办提醒）：启用且有上下限阈值的商品中，负/低/高并集计数 */
    stockWarningCount: defineEndpoint('POST', '/inventory/stock/warning-count', {
      body: StockWarningCountQuerySchema,
      response: z.object({ count: z.number() }),
    }),
};
