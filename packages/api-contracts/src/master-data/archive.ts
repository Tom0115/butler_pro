import { z } from 'zod';
import { countField, idField } from '../core/number-field.js';

// 档案域（品牌/单位）共用的批量形状：品牌页与单位页的「批量删除回报」是同一份数据形状，各写一份必然漂移（坑 94）；域相关的东西（错误码、失败文案、数量上限提示）留在各域文件里。

// 批量删除结果：部分成功语义——不存在 / 被商品引用的行进 skipped 并带原因，其余照删；不存在的行也算 skipped（批量调用方重放安全），这是批量口径，单条删除仍是 NOT_FOUND 非幂等（backend.md「档案域写语义」）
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
