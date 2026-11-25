import { z } from 'zod';
import { moneyInputSchema, quantityInputSchema } from '../../core/money-field.js';
import { countField } from '../../core/number-field.js';
import { importColumn, requiredTextField } from '../../core/text-field.js';
import { TEXT_LIMITS } from '../../core/text-limits.js';
import { CATEGORY_PATH_MAX } from '../../dictionaries/category.js';

// 导入行（人工可读的名称，模板列序）：服务层逐行 safeParse，一行坏只坏一行；编码字符集/保留段在服务层用 assertCodeShape 判。

export const ProductImportRowDtoSchema = z.object({
  row: countField('行号').positive('行号须为正整数').optional(),
  code: importColumn('编码', TEXT_LIMITS.productCode).default(''),
  name: requiredTextField('商品名称', TEXT_LIMITS.productName),
  aliases: importColumn('别名', 500).default(''),
  categoryPath: importColumn('分类', CATEGORY_PATH_MAX).default(''),
  brandName: importColumn('品牌', TEXT_LIMITS.brandName).default(''),
  spec: importColumn('规格', TEXT_LIMITS.spec).default(''),
  unitName: requiredTextField('单位名称', TEXT_LIMITS.unitName),
  purchasePrice: moneyInputSchema('进货价须为数字').optional(),
  salePrice: moneyInputSchema('销售价不能为空且须为数字'),
  initialQty: quantityInputSchema('期初库存须为数字')
    .refine((v) => !v.startsWith('-'), '期初库存不能为负')
    .optional(),
  minStock: moneyInputSchema('库存下限须为数字').optional(),
  maxStock: moneyInputSchema('库存上限须为数字').optional(),
  remark: importColumn('备注', TEXT_LIMITS.longRemark).default(''),
});

export type ProductImportRowDto = z.infer<typeof ProductImportRowDtoSchema>;
