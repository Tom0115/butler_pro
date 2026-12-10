import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { productStatusSchema } from '../product/constants.js';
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

export const STOCK_WARNING_TYPES = [
  STOCK_WARNING.NEGATIVE,
  STOCK_WARNING.LOW,
  STOCK_WARNING.HIGH,
] as const;

export type StockWarningType = (typeof STOCK_WARNING_TYPES)[number];

export const StockItemDtoSchema = z.object({
  productId: idField(),
  code: z.string(),
  productName: z.string(),
  spec: z.string().nullable(),
  brandName: z.string().nullable(),
  categoryName: z.string().nullable(),
  unitName: z.string().nullable(),
  status: productStatusSchema,
  qty: quantityDtoSchema(),
  minStock: quantityDtoSchema().nullable(),
  maxStock: quantityDtoSchema().nullable(),
  warningType: z.enum(STOCK_WARNING_TYPES).nullable(),
});
export type StockItemDto = z.infer<typeof StockItemDtoSchema>;

export const StockListQuerySchema = PageQuerySchema.extend({
  categoryId: optionalIdField(),
  keyword: searchKeyword(),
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
  status: productStatusSchema.optional(),
  hideZero: z.boolean().optional(),
});
export type StockListQuery = z.infer<typeof StockListQuerySchema>;

export const stockContracts = {
  stockList: defineEndpoint('POST', '/inventory/stock/list', {
    body: StockListQuerySchema,
    response: PageResultSchema(StockItemDtoSchema).extend({
      totals: z.object({ totalQty: quantityDtoSchema() }),
    }),
  }),
  stockWarningCount: defineEndpoint('POST', '/inventory/stock/warning-count', {
    response: z.object({ count: z.number() }),
  }),
};
