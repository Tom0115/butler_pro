import { z } from 'zod';
import { cmpDecimal } from '@butler/money-kernel';
import { moneyInputSchema, nonNegativeQuantityInputSchema } from '../core/money-field.js';
import { countField, idField, idListField, nullableIdField, versionField } from '../core/number-field.js';
import { nullableTextAreaField, nullableTextField, requiredTextField } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import {
  PRODUCT_ALIASES_MAX,
  PRODUCT_BATCH_DELETE_SKIP_REASONS,
  PRODUCT_BATCH_IDS_MAX,
  productStatusSchema,
} from './constants.js';
import { codeText, createCodeField, editCodeField } from './code.js';

// ---------------- 批量 ----------------

export const ProductBatchIdsSchema = z.strictObject({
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

const productNameSchema = requiredTextField('商品名称', TEXT_LIMITS.productName);

const aliasesSchema = z
  .array(
    requiredTextField('别名', TEXT_LIMITS.productAlias, { minMessage: '别名不能为空' }).refine(
      (s) => !s.includes(','),
      '别名不能包含逗号',
    ),
  )
  .max(PRODUCT_ALIASES_MAX, `别名最多 ${PRODUCT_ALIASES_MAX} 个`)
  .refine(
    (arr) => Array.from(arr.join(',')).length <= TEXT_LIMITS.productAliasesTotal,
    `别名总长度最长 ${TEXT_LIMITS.productAliasesTotal} 个字符`,
  );

const ProductSaveBaseSchema = z.strictObject({
  code: codeText,
  name: productNameSchema,
  aliases: aliasesSchema.optional(),
  categoryId: nullableIdField().optional(),
  brandId: nullableIdField().optional(),
  spec: nullableTextField('规格', TEXT_LIMITS.spec).optional(),
  unitId: idField({ message: '请选择单位' }),
  salePrice: moneyInputSchema('请输入销售价'),
  purchasePrice: moneyInputSchema('进货价须为数字').nullable().optional(),
  minStock: nonNegativeQuantityInputSchema('库存下限').nullable().optional(),
  maxStock: nonNegativeQuantityInputSchema('库存上限').nullable().optional(),
  status: productStatusSchema.optional(),
  remark: nullableTextAreaField('备注', TEXT_LIMITS.longRemark).optional(),
  initialQty: nonNegativeQuantityInputSchema('期初库存').optional(),
});

export function isStockRangeReversed(
  min: string | null | undefined,
  max: string | null | undefined,
): boolean {
  if (min == null || max == null) return false;
  return cmpDecimal(min, max) > 0;
}

const stockRangeRefine = (v: { minStock?: string | null; maxStock?: string | null }) => {
  try {
    return !isStockRangeReversed(v.minStock, v.maxStock);
  } catch {
    return false;
  }
};

export const STOCK_RANGE_MESSAGE_TEXT = '库存下限不能大于上限';

const STOCK_RANGE_MESSAGE = { message: STOCK_RANGE_MESSAGE_TEXT, path: ['maxStock'] };

export type ProductSaveDto = z.infer<typeof ProductSaveBaseSchema>;

const AT_LEAST_ONE_MESSAGE = { message: '至少要提交一个要改动的字段', path: ['name'] };
const atLeastOneFieldRefine = (v: Record<string, unknown>): boolean =>
  Object.keys(v).some((k) => k !== 'id' && k !== 'version');

export const ProductUpdateSchema = ProductSaveBaseSchema
  .omit({ initialQty: true })
  .extend({
    id: idField(),
    code: editCodeField.optional(),
    version: versionField(),
    name: productNameSchema.optional(),
    unitId: idField({ message: '请选择单位' }).optional(),
    salePrice: moneyInputSchema('请输入销售价').optional(),
  })
  .refine(stockRangeRefine, STOCK_RANGE_MESSAGE)
  .refine(atLeastOneFieldRefine, AT_LEAST_ONE_MESSAGE);

export type ProductUpdateDto = z.infer<typeof ProductUpdateSchema>;

export const ProductCreateSchema = ProductSaveBaseSchema
  .omit({ status: true })
  .extend({ code: createCodeField })
  .refine(stockRangeRefine, STOCK_RANGE_MESSAGE);

export type ProductCreateDto = z.infer<typeof ProductCreateSchema>;

export const ProductUpdatePriceSchema = z
  .strictObject({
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

// ---------------- 命令体（详情/删除） ----------------

export const ProductIdSchema = z.object({ id: idField() });

export type ProductIdDto = z.infer<typeof ProductIdSchema>;

export const ProductDeleteSchema = z.strictObject({ id: idField(), version: versionField() });
export type ProductDeleteDto = z.infer<typeof ProductDeleteSchema>;
