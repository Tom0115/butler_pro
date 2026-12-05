import { z } from 'zod';
import { BatchStatusResultSchema, type BatchStatusResult } from '../core/batch-result.js';
import { moneyDtoSchema, quantityDtoSchema } from '../core/money-field.js';
import { countField, idField, versionField } from '../core/number-field.js';
import { PRICE_TARGET, PRODUCT_BATCH_DELETE_SKIP_REASONS, productStatusSchema } from './constants.js';

export const ProductDtoSchema = z.object({
  id: idField(),
  code: z.string(),
  name: z.string(),
  aliases: z.array(z.string()),
  categoryId: idField().nullable(),
  categoryName: z.string().nullable(),
  brandId: idField().nullable(),
  brandName: z.string().nullable(),
  spec: z.string().nullable(),
  unitId: idField(),
  unitName: z.string(),
  salePrice: moneyDtoSchema(),
  minStock: quantityDtoSchema().nullable(),
  maxStock: quantityDtoSchema().nullable(),
  status: productStatusSchema,
  version: versionField(),
  remark: z.string().nullable(),
  purchasePrice: moneyDtoSchema().nullable(),
  stockQty: quantityDtoSchema().nullable(),
  createdAt: z.string(),
  initialQty: quantityDtoSchema().optional(),
});

export type ProductDto = z.infer<typeof ProductDtoSchema>;

export const ProductSuggestItemDtoSchema = z.object({
  id: idField(),
  code: z.string(),
  name: z.string(),
  spec: z.string().nullable(),
  brandName: z.string().nullable(),
  unitName: z.string(),
  salePrice: moneyDtoSchema(),
  purchasePrice: moneyDtoSchema().nullable(),
  stockQty: quantityDtoSchema().nullable(),
  status: productStatusSchema,
});

export type ProductSuggestItemDto = z.infer<typeof ProductSuggestItemDtoSchema>;

export const ProductPriceRefDtoSchema = z.object({
  productId: idField(),
  salePrice: moneyDtoSchema(),
  purchasePrice: moneyDtoSchema().nullable(),
});

export const ProductPriceHistoryRowDtoSchema = z.object({
  id: idField(),
  target: z.enum([PRICE_TARGET.SALE, PRICE_TARGET.PURCHASE]),
  fromPrice: moneyDtoSchema().nullable(),
  toPrice: moneyDtoSchema().nullable(),
  username: z.string().nullable(),
  createdAt: z.string(),
});

export const ProductSuggestResultSchema = z.object({
  list: z.array(ProductSuggestItemDtoSchema),
  hasMore: z.boolean(),
});

export type ProductSuggestResult = z.infer<typeof ProductSuggestResultSchema>;

export const ProductPriceRefsResultSchema = z.object({
  list: z.array(ProductPriceRefDtoSchema),
});

export type ProductPriceRefsResult = z.infer<typeof ProductPriceRefsResultSchema>;

export const ProductPriceHistoryResultSchema = z.object({
  list: z.array(ProductPriceHistoryRowDtoSchema),
  hasMore: z.boolean(),
});

export type ProductPriceHistoryResult = z.infer<typeof ProductPriceHistoryResultSchema>;

export const ProductBatchStatusResultSchema = BatchStatusResultSchema;
export type ProductBatchStatusResult = BatchStatusResult;
export const ProductBatchCategoryResultSchema = BatchStatusResultSchema;
export type ProductBatchCategoryResult = BatchStatusResult;

export const ProductBatchDeleteResultSchema = z.object({
  deleted: countField('删除行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      name: z.string(),
      reason: z.string(),
      reasonCode: z.enum(PRODUCT_BATCH_DELETE_SKIP_REASONS).optional(),
    }),
  ),
});

export type ProductBatchDeleteResult = z.infer<typeof ProductBatchDeleteResultSchema>;
