import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { moneySchema } from '../core/money.js';
import { boundedTextField, requiredTextField } from '../core/text-field.js';

// ---------------------------------------------------------------------------
// 商品 Excel 批量导入契约（REQUIREMENTS 3.1，M2 附带）：模板行为人工可读的名称而非 id
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点（本域无查询/保存段）
// ---------------------------------------------------------------------------

// 导入列通用卫生统一走 text-field 的 boundedTextField（剥不可见 + trim + 长度护栏；空列 '' 口径不变）
// 品牌名是名称域，额外开 normalizeName 折叠内部空白，保证与写入口同口径（否则 "正  泰" 绕过名称去重）
// 编码列与表单同口径（2026-11-01）：全角字母数字在 L0 统一转半角，随后按半角 ASCII/汉字
// 白名单 + 保留段判定（`Ｐ1001` → `P1001` → 保留段拒）；其余越界字符由白名单拒。
// 这两条判在**服务层行内**（见 product-import.service.ts），因为导入要保逐行失败：
// 一行脏码不该让整批导入被 ZodValidationPipe 拒掉。
//
// 品牌名同理（2026-11-01）：它不经 requiredTextField（有字符集门的那支）而是直接 brand.create，
// 服务层行内先判字符集。

/** 导入行：分类/单位/品牌按名称解析（模板为人工可读的名称而非 id） */
export const ProductImportRowSchema = z.object({
  // 字符集白名单与保留段**不在这里判**：导入允许逐行失败，判在服务层行内（整批拒会把
  // 一行全角码变成"整个文件导入不了"）。白名单实现仍只有 isIdentifierCharset 一份。
  code: boundedTextField('编码', 32).default(''),
  name: requiredTextField('商品名称', 100),
  /** 逗号或顿号分隔的别名串 */
  aliases: boundedTextField('别名', 500).default(''),
  /** 分类路径："食品/饮料/可乐"，/ 分隔最多 5 级；空 = 未分类 */
  categoryPath: boundedTextField('分类路径', 120).default(''),
  brandName: boundedTextField('品牌名', 50, true).default(''),
  /** 空 = 无规格 */
  spec: boundedTextField('规格', 50).default(''),
  unitName: requiredTextField('单位名称', 20),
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
  /**
   * 用户已确认「疑似重复也要导入」（2026-10-27）
   * 需求 3.1 的防重是「强提示 + 人工确认放行」，不是禁止——手工建档早有
   * `confirmed` 逃逸口，导入这边原本是硬拦（无条件失败），两处口径不一致。
   * 传 true 时跳过「名称+规格+品牌全同」的行级拦截；编码冲突/档案停用等
   * 结构性错误仍照常拦（那些不是"疑似"，是真错）。
   */
  confirmed: z.boolean().optional().default(false),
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
