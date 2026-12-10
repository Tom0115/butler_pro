import { z } from 'zod';
import { moneyDtoSchema, quantityDtoSchema } from '../core/money-field.js';
import { idField, versionField } from '../core/number-field.js';
import { PRICE_TARGET, productStatusSchema } from './constants.js';

// ---------------- DTO（读） ----------------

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

const productSuggestItemDtoSchema = z.object({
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

export type ProductSuggestItemDto = z.infer<typeof productSuggestItemDtoSchema>;

const productPriceRefDtoSchema = z.object({
  productId: idField(),
  salePrice: moneyDtoSchema(),
  purchasePrice: moneyDtoSchema().nullable(),
});

const productPriceHistoryRowDtoSchema = z.object({
  id: idField(),
  target: z.enum([PRICE_TARGET.SALE, PRICE_TARGET.PURCHASE]),
  fromPrice: moneyDtoSchema().nullable(),
  toPrice: moneyDtoSchema().nullable(),
  username: z.string().nullable(),
  createdAt: z.string(),
});

export const ProductSuggestResultSchema = z.object({
  list: z.array(productSuggestItemDtoSchema),
  hasMore: z.boolean(),
});

export type ProductSuggestResult = z.infer<typeof ProductSuggestResultSchema>;

export const ProductPriceRefsResultSchema = z.object({
  list: z.array(productPriceRefDtoSchema),
});

export type ProductPriceRefsResult = z.infer<typeof ProductPriceRefsResultSchema>;

export const ProductPriceHistoryResultSchema = z.object({
  list: z.array(productPriceHistoryRowDtoSchema),
  hasMore: z.boolean(),
});

export type ProductPriceHistoryResult = z.infer<typeof ProductPriceHistoryResultSchema>;

export interface ProductNotFoundDetails {
  missingProductIds: string[];
}

export interface ProductDisabledDetails {
  disabledProductIds: string[];
}
