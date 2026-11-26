import { z } from 'zod';
import { dec } from '@butler/money-kernel';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { moneyDtoSchema, moneyInputSchema, quantityDtoSchema, quantityInputSchema } from '../core/money-field.js';
import {
  foldFullwidth,
  hasSearchableChar,
  IDENTIFIER_CHARSET_MESSAGE,
  isIdentifierCharset,
  nullableTextAreaField,
  nullableTextField,
  requiredTextField,
  searchKeyword,
  stripInvisible,
} from '../core/text-field.js';
import { countField, idField, idListField, nullableIdField, optionalIdField, versionField } from '../core/number-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import {
  BatchStatusResultSchema,
  type BatchStatusResult,
} from '../core/batch-result.js';

export const PRODUCT_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type ProductStatus = (typeof PRODUCT_STATUS)[keyof typeof PRODUCT_STATUS];

export const PRODUCT_STATUS_NAMES: Record<ProductStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

export const PRODUCT_BATCH_IDS_MAX = 200;

export const productStatusSchema = z.enum([PRODUCT_STATUS.ENABLED, PRODUCT_STATUS.DISABLED]);

export const PRODUCT_STOCK_FILTER = {
  IN: 'in',
  ZERO: 'zero',
  NEGATIVE: 'negative',
} as const;

export type ProductStockFilter =
  (typeof PRODUCT_STOCK_FILTER)[keyof typeof PRODUCT_STOCK_FILTER];

export const AUTO_CODE_PREFIX = 'P';
export const AUTO_CODE_MAX_DIGITS = 18;
export const AUTO_CODE_RESERVED_PATTERN = new RegExp(`^${AUTO_CODE_PREFIX}[0-9]+$`, 'i');
export const AUTO_CODE_WATERMARK_PATTERN = `^${AUTO_CODE_PREFIX}[0-9]{1,${AUTO_CODE_MAX_DIGITS}}$`;
export const AUTO_CODE_RESERVED_MESSAGE = `以 ${AUTO_CODE_PREFIX} 开头的纯数字是系统自动编码，请换一个`;

export const PRICE_TARGET = { SALE: 'sale', PURCHASE: 'purchase' } as const;

export type PriceTarget = (typeof PRICE_TARGET)[keyof typeof PRICE_TARGET];

export const PRICE_TARGET_NAMES: Record<PriceTarget, string> = { sale: '售价', purchase: '进货价' };

export const PRODUCT_PRICE_HISTORY_LIMIT = 100;

export const PRODUCT_BATCH_DELETE_SKIP_REASON = {
  MISSING: 'missing',
  REFERENCED: 'referenced',
  HAS_STOCK: 'has_stock',
  HAS_RECORDS: 'has_records',
} as const;

export const PRODUCT_BATCH_DELETE_SKIP_REASONS = [
  PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING,
  PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED,
  PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK,
  PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS,
] as const;
export type ProductBatchDeleteSkipReason = (typeof PRODUCT_BATCH_DELETE_SKIP_REASONS)[number];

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
  minStock: moneyDtoSchema().nullable(),
  maxStock: moneyDtoSchema().nullable(),
  status: productStatusSchema,
  version: versionField(),
  remark: z.string().nullable(),
  purchasePrice: moneyDtoSchema().nullable(),
  qty: quantityDtoSchema().nullable(),
  createdAt: z.string(),
  initialQty: moneyDtoSchema().optional(),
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
  qty: quantityDtoSchema().nullable(),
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
  keywords: searchKeyword(50).refine((v) => (v ?? '').trim().length > 0, {
    message: '请输入商品关键字',
    path: ['keywords'],
  }),
  limit: z.coerce
    .number({ message: '候选条数须为数字' })
    .int('候选条数须为整数')
    .min(1, '候选条数至少 1 条')
    .max(50, '候选条数最多 50 条')
    .default(20),
});

export type ProductSuggestQuery = z.infer<typeof ProductSuggestQuerySchema>;

export const ProductSuggestResultSchema = z.object({
  list: z.array(ProductSuggestItemDtoSchema),
  hasMore: z.boolean(),
});

export type ProductSuggestResult = z.infer<typeof ProductSuggestResultSchema>;

export const ProductPriceRefsQuerySchema = z.object({
  productIds: idListField({ max: PRODUCT_BATCH_IDS_MAX, emptyMessage: '至少传一个商品' }),
});

export type ProductPriceRefsQuery = z.infer<typeof ProductPriceRefsQuerySchema>;

export const ProductPriceRefsResultSchema = z.object({
  list: z.array(ProductPriceRefDtoSchema),
});

export type ProductPriceRefsResult = z.infer<typeof ProductPriceRefsResultSchema>;

export const ProductPriceHistoryResultSchema = z.object({
  list: z.array(ProductPriceHistoryRowDtoSchema),
  hasMore: z.boolean(),
});

export type ProductPriceHistoryResult = z.infer<typeof ProductPriceHistoryResultSchema>;

// ---------------- 批量操作（商品列表多选 → 移至分类 / 删除 / 启用停用） ----------------

export const ProductBatchIdsSchema = z.object({
  ids: idListField({
    max: PRODUCT_BATCH_IDS_MAX,
    emptyMessage: '请先勾选商品',
    maxMessage: `单次最多 ${PRODUCT_BATCH_IDS_MAX} 个商品`,
  }),
});

export type ProductBatchIdsDto = z.infer<typeof ProductBatchIdsSchema>;

export const ProductBatchCategorySchema = ProductBatchIdsSchema.extend({
  categoryId: nullableIdField(),
});

export type ProductBatchCategoryDto = z.infer<typeof ProductBatchCategorySchema>;

export const ProductBatchStatusSchema = ProductBatchIdsSchema.extend({
  status: productStatusSchema,
});

export type ProductBatchStatusDto = z.infer<typeof ProductBatchStatusSchema>;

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

// ---------------- 保存 ----------------

const CODE_WHITESPACE_RE = /[\t\n\r\v\f\u3000]/g;

export function normalizeCodeInput(raw: string): string {
  return foldFullwidth(stripInvisible(raw.normalize('NFC').replace(CODE_WHITESPACE_RE, ' '))).trim();
}

export const CODE_SPACE_MESSAGE = '不能包含空格';
export const CODE_NEEDS_CHAR_MESSAGE = '至少要有一个字母、数字或汉字';

export function codeIssue(s: string): string | null {
  if (/\s/.test(s)) return CODE_SPACE_MESSAGE;
  if (!isIdentifierCharset(s)) return IDENTIFIER_CHARSET_MESSAGE;
  if (!hasSearchableChar(s)) return CODE_NEEDS_CHAR_MESSAGE;
  return null;
}

export function isReservedAutoCode(raw: string): boolean {
  return AUTO_CODE_RESERVED_PATTERN.test(normalizeCodeInput(raw));
}

const codeText = z
  .string()
  .transform(normalizeCodeInput)
  .pipe(
    z
      .string()
      .max(32, '商品编码最长 32 位')
      .superRefine((s, ctx) => {
        if (s === '') return;
        const issue = codeIssue(s);
        if (issue) ctx.addIssue({ code: 'custom', message: `商品编码${issue}` });
      }),
  );

const requiredCodeField = codeText
  .pipe(z.string().min(1, '请输入商品编码'))
  .refine((s) => !isReservedAutoCode(s), AUTO_CODE_RESERVED_MESSAGE);

const requiredCodeFieldEdit = codeText.pipe(z.string().min(1, '请输入商品编码'));

const optionalCodeField = codeText
  .refine((s) => !isReservedAutoCode(s), AUTO_CODE_RESERVED_MESSAGE)
  .transform((s) => (s === '' ? undefined : s))
  .optional();

const aliasesSchema = z
  .array(
    requiredTextField('别名', 50, { minMessage: '别名不能为空' }).refine(
      (s) => !s.includes(','),
      '别名不能包含逗号',
    ),
  )
  .max(20, '别名最多 20 个')
  .refine((arr) => Array.from(arr.join(',')).length <= 500, '别名总长度最长 500 个字符');

const ProductSaveBaseSchema = z.object({
  code: requiredCodeField,
  name: requiredTextField('商品名称', TEXT_LIMITS.productName),
  aliases: aliasesSchema.default([]),
  categoryId: nullableIdField().optional(),
  brandId: nullableIdField().default(null),
  spec: nullableTextField('规格', TEXT_LIMITS.spec).default(null),
  unitId: idField({ message: '请选择单位' }),
  salePrice: moneyInputSchema('请输入销售价'),
  purchasePrice: moneyInputSchema('进货价须为数字').nullable().optional(),
  minStock: moneyInputSchema('库存下限须为数字').nullable().default(null),
  maxStock: moneyInputSchema('库存上限须为数字').nullable().default(null),
  status: productStatusSchema.default(PRODUCT_STATUS.ENABLED),
  remark: nullableTextAreaField('备注', TEXT_LIMITS.longRemark).default(null),
  initialQty: quantityInputSchema('期初库存须为数字')
    .refine((v) => !v.startsWith('-'), '期初库存不能为负')
    .optional(),
});

const minMaxRefine = (v: { minStock?: string | null; maxStock?: string | null }) => {
  if (v.minStock == null || v.maxStock == null) return true;
  try {
    return dec(v.minStock).lte(dec(v.maxStock));
  } catch {
    return false;
  }
};

const MIN_MAX_MESSAGE = { message: '库存下限不能大于上限', path: ['maxStock'] };

export type ProductSaveDto = z.infer<typeof ProductSaveBaseSchema>;

const AT_LEAST_ONE_MESSAGE = { message: '至少要提交一个要改动的字段', path: ['name'] };
const atLeastOneFieldRefine = (v: Record<string, unknown>): boolean =>
  Object.keys(v).some((k) => k !== 'id' && k !== 'version');

export const ProductUpdateSchema = ProductSaveBaseSchema.omit({
  initialQty: true,
  aliases: true,
  brandId: true,
  spec: true,
  minStock: true,
  maxStock: true,
  status: true,
  remark: true,
})
  .extend({
    id: idField(),
    code: requiredCodeFieldEdit.optional(),
    version: versionField(),
    name: requiredTextField('商品名称', TEXT_LIMITS.productName).optional(),
    unitId: idField({ message: '请选择单位' }).optional(),
    salePrice: moneyInputSchema('请输入销售价').optional(),
    aliases: aliasesSchema.optional(),
    brandId: nullableIdField().optional(),
    spec: nullableTextField('规格', TEXT_LIMITS.spec).optional(),
    minStock: moneyInputSchema('库存下限须为数字').nullable().optional(),
    maxStock: moneyInputSchema('库存上限须为数字').nullable().optional(),
    status: productStatusSchema.optional(),
    remark: nullableTextAreaField('备注', TEXT_LIMITS.longRemark).optional(),
  })
  .refine(minMaxRefine, MIN_MAX_MESSAGE)
  .refine(atLeastOneFieldRefine, AT_LEAST_ONE_MESSAGE);

export type ProductUpdateDto = z.infer<typeof ProductUpdateSchema>;

export const ProductCreateSchema = ProductSaveBaseSchema
  .omit({ status: true })
  .extend({ code: optionalCodeField })
  .refine(minMaxRefine, MIN_MAX_MESSAGE);

export type ProductCreateDto = z.infer<typeof ProductCreateSchema>;

export const ProductUpdatePriceSchema = z
  .object({
    id: idField(),
    salePrice: moneyInputSchema('售价须为数字').optional(),
    purchasePrice: moneyInputSchema('进货价须为数字').nullable().optional(),
    expectedSalePrice: moneyInputSchema('期望售价须为数字').optional(),
    expectedPurchasePrice: moneyInputSchema('期望进货价须为数字').nullable().optional(),
  })
  .refine((v) => v.salePrice != null || v.purchasePrice !== undefined, {
    message: '请填写新价格',
    path: ['salePrice'],
  })
  .superRefine((v, ctx) => {
    if (v.salePrice !== undefined && v.expectedSalePrice === undefined) {
      ctx.addIssue({ code: 'custom', message: '改价必须携带期望售价', path: ['expectedSalePrice'] });
    }
    if (v.purchasePrice !== undefined && v.expectedPurchasePrice === undefined) {
      ctx.addIssue({ code: 'custom', message: '改价必须携带期望进货价', path: ['expectedPurchasePrice'] });
    }
  });

export type ProductUpdatePriceDto = z.infer<typeof ProductUpdatePriceSchema>;

export const ProductIdSchema = z.object({ id: idField() });

export type ProductIdDto = z.infer<typeof ProductIdSchema>;

export const ProductDeleteSchema = z.object({ id: idField(), version: versionField() });
export type ProductDeleteDto = z.infer<typeof ProductDeleteSchema>;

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
    response: ProductBatchCategoryResultSchema,
  }),
  productBatchStatus: defineEndpoint('POST', '/product/batch-status', {
    body: ProductBatchStatusSchema,
    response: ProductBatchStatusResultSchema,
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
};
