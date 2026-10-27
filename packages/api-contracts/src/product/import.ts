import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { moneySchema } from '../core/money.js';
import { nameField, stripInvisible } from '../core/text-field.js';

// ---------------------------------------------------------------------------
// 商品 Excel 批量导入契约（REQUIREMENTS 3.1，M2 附带）：模板行为人工可读的名称而非 id
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点（本域无查询/保存段）
// ---------------------------------------------------------------------------

// 导入列通用卫生：剥不可见字符 + trim + 长度护栏（text-field 同一字符集；空列 '' 口径不变）
const importColumn = (label: string, max: number) =>
  z
    .string()
    .transform((s) => stripInvisible(s).trim())
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`));

/** 导入行：分类/单位/品牌按名称解析（模板为人工可读的名称而非 id） */
export const ProductImportRowSchema = z.object({
  /** 空 = 自动生成流水号；填了则不与已有重复（任意字符组合） */
  code: importColumn('编码', 32).default(''),
  name: nameField('商品', 100),
  /** 逗号或顿号分隔的别名串 */
  aliases: importColumn('别名', 500).default(''),
  /** 分类路径："食品/饮料/可乐"，/ 分隔最多 5 级；空 = 未分类 */
  categoryPath: importColumn('分类路径', 120).default(''),
  brandName: importColumn('品牌名', 50).default(''),
  /** 空 = 无规格 */
  spec: importColumn('规格', 50).default(''),
  unitName: nameField('单位', 20),
  /** 档案进货价（人工维护的参考价） */
  purchasePrice: moneySchema('进货价须为数字').optional(),
  salePrice: moneySchema('销售价不能为空且须为数字'),
  initialQty: moneySchema('期初库存须为数字').optional(),
  minStock: moneySchema('库存下限须为数字').optional(),
  maxStock: moneySchema('库存上限须为数字').optional(),
});

export type ProductImportRowDto = z.infer<typeof ProductImportRowSchema>;

export const ProductImportSchema = z.object({
  rows: z
    .array(ProductImportRowSchema)
    .min(1, '没有可导入的数据')
    .max(1000, '一次最多导入 1000 行，请拆分后分批导入'),
});

export type ProductImportDto = z.infer<typeof ProductImportSchema>;

export const ProductImportResultSchema = z.object({
  results: z.array(
    z.object({
      row: z.number(), // 1 起行号（对应模板数据行）
      name: z.string(),
      /** 成功为生成的编码，失败为 null */
      code: z.string().nullable(),
      success: z.boolean(),
      /** 失败原因（可直接展示） */
      message: z.string(),
    }),
  ),
  successCount: z.number(),
  failCount: z.number(),
});

export type ProductImportResult = z.infer<typeof ProductImportResultSchema>;

export const productImportContract = defineEndpoint('POST', '/product/import', {
  body: ProductImportSchema,
  response: ProductImportResultSchema,
});
