import { z } from 'zod';
import { PageQuerySchema } from '../core/endpoint.js';
import { searchKeyword } from '../core/text-field.js';
import { countField, idField } from '../core/number-field.js';
import { productStatusSchema } from '../product/product.js';

// 档案域（品牌/单位）共用的读侧与批量形状：品牌页与单位页的「引用商品抽屉」和「批量删除回报」是同一份数据形状，各写一份必然漂移（坑 94）；域相关的东西（错误码、失败文案、数量上限提示）留在各域文件里，可复用的只有这些纯形状。

// 引用明细入参：id 定位档案行 + 关键字过滤 + 分页（档案不存在时由服务端报 XXX_NOT_FOUND，而不是回空列表——抽屉静默空白比报错更难排查）
export const ArchiveUsageQuerySchema = z
  .object({
    id: idField(),
    keyword: searchKeyword(100),
  })
  .extend(PageQuerySchema.shape);

export type ArchiveUsageQuery = z.infer<typeof ArchiveUsageQuerySchema>;

// 引用明细行：只取辨认商品所需的列（编码/名称/规格/状态），金额与库存不进来
export const ArchiveUsageRowSchema = z.object({
  id: idField(),
  code: z.string(),
  name: z.string(),
  spec: z.string().nullable(),
  status: productStatusSchema,
});

export type ArchiveUsageRow = z.infer<typeof ArchiveUsageRowSchema>;

export const ArchiveUsageResultSchema = z.object({
  list: z.array(ArchiveUsageRowSchema),
  total: countField('引用商品数'),
});

export type ArchiveUsageResult = z.infer<typeof ArchiveUsageResultSchema>;

// 批量删除结果：部分成功语义——不存在 / 被商品引用的行进 skipped 并带原因，其余照删；不存在的行也算 skipped（批量调用方重放安全），这是批量口径，单条删除仍是 NOT_FOUND 非幂等（api.md「档案域写语义」）
export const ArchiveBatchDeleteResultSchema = z.object({
  deleted: countField('删除行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export type ArchiveBatchDeleteResult = z.infer<typeof ArchiveBatchDeleteResultSchema>;

// 批量启停结果：updated 是真正改了状态的行数；skipped 逐行说明「勾了却没改」的原因——already（本来就是目标状态，无事可做）/ missing（行已经不存在，数据变了）。
// 只回 updated 会把这两种情况混成一句「更新 0 个」：前者可以什么都不做，后者必须让用户刷新列表，文案不能一样。
export const ArchiveBatchStatusResultSchema = z.object({
  updated: countField('更新行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      reason: z.enum(['already', 'missing']),
    }),
  ),
});

export type ArchiveBatchStatusResult = z.infer<typeof ArchiveBatchStatusResultSchema>;
