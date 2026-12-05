import { z } from 'zod';
import { moneyInputSchema, nonNegativeQuantityInputSchema } from '../../core/money-field.js';
import { countField } from '../../core/number-field.js';
import { importColumn, requiredTextField } from '../../core/text-field.js';
import { TEXT_LIMITS } from '../../core/text-limits.js';
import { CATEGORY_PATH_MAX } from '../../dictionaries/category.js';
import { PRODUCT_FIELD_LABELS } from '../constants.js';

// ---------------- DTO（读） ----------------

export const ProductImportRowDtoSchema = z.object({
  row: countField(PRODUCT_FIELD_LABELS.row).positive('行号须为正整数').optional(),
  code: importColumn(PRODUCT_FIELD_LABELS.code, TEXT_LIMITS.productCode).default(''),
  name: requiredTextField(PRODUCT_FIELD_LABELS.name, TEXT_LIMITS.productName),
  aliases: importColumn(PRODUCT_FIELD_LABELS.aliases, TEXT_LIMITS.productAliasesTotal).default(''),
  categoryPath: importColumn(PRODUCT_FIELD_LABELS.categoryPath, CATEGORY_PATH_MAX).default(''),
  brandName: importColumn(PRODUCT_FIELD_LABELS.brandName, TEXT_LIMITS.brandName).default(''),
  spec: importColumn(PRODUCT_FIELD_LABELS.spec, TEXT_LIMITS.spec).default(''),
  unitName: requiredTextField(PRODUCT_FIELD_LABELS.unitName, TEXT_LIMITS.unitName),
  purchasePrice: moneyInputSchema('进货价须为数字').optional(),
  salePrice: moneyInputSchema('销售价不能为空且须为数字'),
  initialQty: nonNegativeQuantityInputSchema(PRODUCT_FIELD_LABELS.initialQty).optional(),
  minStock: nonNegativeQuantityInputSchema(PRODUCT_FIELD_LABELS.minStock).optional(),
  maxStock: nonNegativeQuantityInputSchema(PRODUCT_FIELD_LABELS.maxStock).optional(),
  remark: importColumn(PRODUCT_FIELD_LABELS.remark, TEXT_LIMITS.longRemark).default(''),
});

export type ProductImportRowDto = z.infer<typeof ProductImportRowDtoSchema>;
