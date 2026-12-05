import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageResultSchema } from '../core/pagination.js';
import { BatchStatusResultSchema } from '../core/batch-result.js';
import {
  ProductDtoSchema,
  ProductPriceHistoryResultSchema,
  ProductPriceRefsResultSchema,
  ProductSuggestResultSchema,
} from './dto.js';
import {
  ProductListQuerySchema,
  ProductPriceRefsQuerySchema,
  ProductSuggestQuerySchema,
} from './query.js';
import {
  ProductBatchCategorySchema,
  ProductBatchDeleteResultSchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  ProductCreateSchema,
  ProductDeleteSchema,
  ProductIdSchema,
  ProductUpdatePriceSchema,
  ProductUpdateSchema,
} from './save.js';
import { ImportValidateRequestSchema, ImportValidateResultSchema } from './import/validate.js';
import { ImportCommitRequestSchema, ImportCommitResultSchema } from './import/commit.js';

// ---------------- 端点 ----------------

export const productContracts = {
  productList: defineEndpoint('POST', '/product/list', {
    body: ProductListQuerySchema,
    response: PageResultSchema(ProductDtoSchema),
  }),
  productSuggest: defineEndpoint('POST', '/product/suggest', {
    body: ProductSuggestQuerySchema,
    response: ProductSuggestResultSchema,
  }),
  productPriceRefs: defineEndpoint('POST', '/product/price-refs', {
    body: ProductPriceRefsQuerySchema,
    response: ProductPriceRefsResultSchema,
  }),
  productDetail: defineEndpoint('POST', '/product/detail', {
    body: ProductIdSchema,
    response: ProductDtoSchema,
  }),
  productCreate: defineEndpoint('POST', '/product/create', {
    body: ProductCreateSchema,
    response: ProductDtoSchema,
  }),
  productUpdate: defineEndpoint('POST', '/product/update', {
    body: ProductUpdateSchema,
    response: ProductDtoSchema,
  }),
  productDelete: defineEndpoint('POST', '/product/delete', {
    body: ProductDeleteSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  productBatchCategory: defineEndpoint('POST', '/product/batch-category', {
    body: ProductBatchCategorySchema,
    response: BatchStatusResultSchema,
  }),
  productBatchStatus: defineEndpoint('POST', '/product/batch-status', {
    body: ProductBatchStatusSchema,
    response: BatchStatusResultSchema,
  }),
  productBatchDelete: defineEndpoint('POST', '/product/batch-delete', {
    body: ProductBatchIdsSchema,
    response: ProductBatchDeleteResultSchema,
  }),
  productUpdatePrice: defineEndpoint('POST', '/product/update-price', {
    body: ProductUpdatePriceSchema,
    response: ProductDtoSchema,
  }),
  productPriceHistory: defineEndpoint('POST', '/product/price-history', {
    body: ProductIdSchema,
    response: ProductPriceHistoryResultSchema,
  }),
  productImportValidate: defineEndpoint('POST', '/product/import/validate', {
    body: ImportValidateRequestSchema,
    response: ImportValidateResultSchema,
  }),
  productImportCommit: defineEndpoint('POST', '/product/import/commit', {
    body: ImportCommitRequestSchema,
    response: ImportCommitResultSchema,
  }),
};
