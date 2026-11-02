import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { moneySchema } from '../core/money.js';
import { importColumn, requiredTextField } from '../core/text-field.js';

// ---------------------------------------------------------------------------
// 商品 Excel 批量导入契约（REQUIREMENTS 3.1，M2 附带）：模板行为人工可读的名称而非 id
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点（本域无查询/保存段）
// ---------------------------------------------------------------------------

// 导入列通用卫生统一走 text-field 的 importColumn（L1 单行：剥不可见 + 空白压缩 + 全角转半角 +
// 长度护栏；空列 '' 口径不变）。品牌名也在其中——与写入口同一个 toSingleLine，
// "正  泰" 因此折叠成 "正 泰"，绕不过品牌去重。
//
// 行校验全部在**服务层逐行执行**（2026-11-02，见 product-import.service.ts 的 import()）：
// 这份 ProductImportRowSchema 只被服务层 `safeParse` 使用，端点 body 只守"信封"（是对象数组、
// 行数 ≤1000）。理由是导入的卖点是**逐行失败**——一行名字空着不该让整批 1000 行被
// ZodValidationPipe 拒掉。编码的字符集/保留段、分类路径、品牌单位存在性等业务校验本来就在
// 服务层行内，现在行格式校验与它们同层，失败粒度只有一种：一行坏只坏一行。

/** 导入行：分类/单位/品牌按名称解析（模板为人工可读的名称而非 id） */
export const ProductImportRowSchema = z.object({
  // 这里只做形状与归一（L0/L1 + 长度）；字符集白名单与保留段判在服务层行内，
  // 与其他行级错误同一套"一行坏只坏一行"的语义。白名单实现仍只有 isIdentifierCharset 一份。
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
  initialQty: moneySchema('期初库存须为数字').optional(),
  minStock: moneySchema('库存下限须为数字').optional(),
  maxStock: moneySchema('库存上限须为数字').optional(),
});

export type ProductImportRowDto = z.infer<typeof ProductImportRowSchema>;

export const ProductImportSchema = z.object({
  // 只守信封：必须是"对象数组"且行数在契约上限内。行内字段值交给服务层逐行 safeParse ——
  // 写在这里就意味着"一行坏了整批 400"，与逐行失败的卖点直接矛盾（2026-11-02 修）。
  // 仍要求元素是对象（不是 z.unknown）：数组里塞数字是客户端 bug，不该降级成行失败。
  rows: z
    .array(z.record(z.string(), z.unknown()))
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
