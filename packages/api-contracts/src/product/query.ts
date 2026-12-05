import { z } from 'zod';
import { PageQuerySchema } from '../core/pagination.js';
import { searchKeyword } from '../core/text-field.js';
import { idListField, optionalIdField } from '../core/number-field.js';
import {
  PRODUCT_BATCH_IDS_MAX,
  PRODUCT_STOCK_FILTER,
  PRODUCT_SUGGEST_LIMIT_DEFAULT,
  PRODUCT_SUGGEST_LIMIT_MAX,
  productStatusSchema,
} from './constants.js';

// ---------------- 查询 ----------------

export const ProductListQuerySchema = PageQuerySchema.extend({
  keywords: searchKeyword(),
  categoryId: optionalIdField(),
  uncategorized: z.boolean().optional(),
  brandId: optionalIdField(),
  stock: z
    .enum([PRODUCT_STOCK_FILTER.IN, PRODUCT_STOCK_FILTER.ZERO, PRODUCT_STOCK_FILTER.NEGATIVE])
    .optional(),
  status: productStatusSchema.optional(),
});

export type ProductListQuery = z.infer<typeof ProductListQuerySchema>;

export const ProductSuggestQuerySchema = z.object({
  keywords: searchKeyword().refine((v) => (v ?? '').trim().length > 0, {
    message: '请输入商品关键字',
    path: ['keywords'],
  }),
  limit: z.coerce
    .number({ message: '候选条数须为数字' })
    .int('候选条数须为整数')
    .min(1, '候选条数至少 1 条')
    .max(PRODUCT_SUGGEST_LIMIT_MAX, `候选条数最多 ${PRODUCT_SUGGEST_LIMIT_MAX} 条`)
    .default(PRODUCT_SUGGEST_LIMIT_DEFAULT),
});

export type ProductSuggestQuery = z.infer<typeof ProductSuggestQuerySchema>;

export const ProductPriceRefsQuerySchema = z.object({
  productIds: idListField({ max: PRODUCT_BATCH_IDS_MAX, emptyMessage: '至少传一个商品' }),
});

export type ProductPriceRefsQuery = z.infer<typeof ProductPriceRefsQuerySchema>;
