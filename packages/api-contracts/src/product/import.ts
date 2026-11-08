import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { moneySchema, quantitySchema } from '../core/money.js';
import { countField } from '../core/number-field.js';
import { importColumn, requiredTextField } from '../core/text-field.js';

/** 单次导入行数上限：前端按 200/批分块提交；后端以此硬上限兜住「1000 行一次性串行逐行事务」可能超过请求超时预算（逐行独立事务，不共享快照） */
export const PRODUCT_IMPORT_ROWS_MAX = 300;

// 商品 Excel 批量导入契约（REQUIREMENTS 3.1，M2 附带）：模板行为人工可读的名称而非 id；文件内段序（backend.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点（本域无查询/保存段）

// 导入列通用卫生统一走 text-field 的 importColumn（L1 单行：剥不可见 + 空白压缩 + 全角转半角 + 长度护栏；空列 '' 口径不变），品牌名同在——与写入口同一个 toSingleLine，「正  泰」因此折叠成「正 泰」，绕不过品牌去重；行校验全部在服务层逐行执行：这份 schema 只被服务层 safeParse 使用，端点 body 只守信封（是对象数组、行数 ≤1000），理由是导入的卖点是逐行失败——一行名字空着不该让整批 1000 行被 ZodValidationPipe 拒掉。

/** 导入行：分类/单位/品牌按名称解析（模板为人工可读的名称而非 id） */
export const ProductImportRowSchema = z.object({
  // Excel 表内真实行号（表头算第 1 行；客户端解析后回传，结果表原样回显）。
  // 不能拿数组下标代替：整行全空的空行会被跳过，下标与用户看到的 Excel 行号就对不上了。
  // 缺省（非本前端客户端）时服务端回落成下标 +1，保持向后兼容。
  row: countField('行号').positive('行号须为正整数').optional(),
  // 这里只做形状与归一（L0/L1 + 长度）；字符集白名单与保留段判在服务层行内，与其他行级错误同一套「一行坏只坏一行」的语义，白名单实现仍只有 isIdentifierCharset 一份。
  code: importColumn('编码', 32).default(''),
  name: requiredTextField('商品名称', 100),
  /** 逗号或顿号分隔的别名串 */
  aliases: importColumn('别名', 500).default(''),
  /** 分类路径："食品/饮料/可乐"，/ 分隔最多 5 级；空 = 未分类 */
  categoryPath: importColumn('分类路径', 120).default(''),
  brandName: importColumn('品牌名', 50).default(''),
  /** 空 = 无规格 */
  spec: importColumn('规格', 50).default(''),
  unitName: requiredTextField('单位名称', 20),
  /** 档案进货价（人工维护的参考价） */
  purchasePrice: moneySchema('进货价须为数字').optional(),
  salePrice: moneySchema('销售价不能为空且须为数字'),
  // 数量域 + 显式拒负（2026-11-03）：此前用金额工厂，与表单的 quantitySchema 是两份口径（同样一条数据在导入能过、表单被拒）；
  // quantitySchema 带符号，负期初会被服务层当「没库存」静默跳过，不如入口就拒——与 ProductSaveBaseSchema.initialQty 逐字同口径
  initialQty: quantitySchema('期初库存须为数字')
    .refine((v) => !v.startsWith('-'), '期初库存不能为负')
    .optional(),
  minStock: moneySchema('库存下限须为数字').optional(),
  maxStock: moneySchema('库存上限须为数字').optional(),
});

export type ProductImportRowDto = z.infer<typeof ProductImportRowSchema>;

export const ProductImportSchema = z.object({
  // 只守信封：必须是「对象数组」且行数在契约上限内，行内字段值交给服务层逐行 safeParse——写在这里就意味着「一行坏了整批 400」，与逐行失败的卖点直接矛盾；仍要求元素是对象（不是 z.unknown）：数组里塞数字是客户端 bug，不该降级成行失败。
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, '没有可导入的数据')
    .max(PRODUCT_IMPORT_ROWS_MAX, `一次最多导入 ${PRODUCT_IMPORT_ROWS_MAX} 行，请拆分后分批导入`),
  // 没有「疑似重复也照样导入」的开关（2026-11-02 起）：名称+规格+品牌 全同由数据库唯一索引拦死，撞了的行在结果表里逐行报「已存在同名同规格商品（编码 X）」。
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
