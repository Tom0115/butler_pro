import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../core/endpoint.js';
import { nameField, nullableTextAreaField, searchKeyword } from '../core/text-field.js';
import {
  idField,
  idListField,
  optionalVersionField,
  versionField,
  countField,
} from '../core/number-field.js';
import { productStatusSchema } from '../product/product.js';

// ---------------------------------------------------------------------------
// 品牌（REQUIREMENTS 5.5；表结构 server/prisma/schema/product.prisma）
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
// ---------------------------------------------------------------------------

/** 品牌状态：停用 = 退出新建商品候选与随手建；历史商品引用不受影响（封闭小集合，DB 层 Prisma enum） */
export const BRAND_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type BrandStatus = (typeof BRAND_STATUS)[keyof typeof BRAND_STATUS];

export const BRAND_STATUS_NAMES: Record<BrandStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// 状态 wire 枚举只此一份（零外部消费故不导出）：DTO 与保存入参引用同一实例
const brandStatusSchema = z.enum([BRAND_STATUS.ENABLED, BRAND_STATUS.DISABLED]);

// 品牌名输入规则只此一份：保存与联想随手建共用（名域工厂：剥不可见字符 + trim 防重档；
// 大小写变体的重档由服务层忽略大小写预检拦截）
const brandNameSchema = nameField('品牌', 50);

// ---------------- DTO（读） ----------------

export const BrandDtoSchema = z.object({
  id: idField(),
  name: z.string().min(1, '品牌名称不能为空').max(50, '品牌名称最长 50 个字符'),
  status: brandStatusSchema,
  remark: z.string().max(200, '备注最长 200 个字符').nullable(),
  createdAt: z.string(),
  // 乐观锁版本号（2026-10-28）：编辑时随请求回传，服务端 CAS 比对后自增，
  // 防两名用户并发改同一品牌造成"后写盖前写"（丢失更新）
  version: versionField(),
});

export type BrandDto = z.infer<typeof BrandDtoSchema>;

// 品牌下拉选项：在 id/name/status 外带 searchToken（名称+全拼+首字母，小写空格分隔），
// 供前端 NSelect 本地 filter 命中拼音/首字母（服务端 brandOptions 已按同一 token 过滤）。
// 返回全量含停用品牌，停用项由前端灰显；searchToken 只用于筛选，不展示。
export const BrandOptionSchema = BrandDtoSchema.pick({
  id: true,
  name: true,
  status: true,
}).extend({
  searchToken: z.string(),
});

export type BrandOption = z.infer<typeof BrandOptionSchema>;

// 品牌列表行：档案字段 + 引用商品数（2026-10-28 引用可见性）。
// 删除/停用前先看到"有多少商品在用"，点数字进抽屉看明细（brandUsage）——不再只有事后 toast。
export const BrandListRowSchema = BrandDtoSchema.extend({
  productCount: countField('引用商品数'),
});

export type BrandListRow = z.infer<typeof BrandListRowSchema>;

export const BrandIdSchema = z.object({
  id: idField(),
  // 乐观锁（P3）：带上时「看到即删」，版本不符拒 BRAND_VERSION_CONFLICT；
  // 不带则退化为无条件删除（幂等），兼容非 UI 调用方
  version: optionalVersionField(),
});
export type BrandIdDto = z.infer<typeof BrandIdSchema>;

// ---------------- 查询 ----------------

// 关键字过滤入参（brandOptions 用；不分页，全量返回本地筛选——品牌量级小）
export const BrandOptionsQuerySchema = z.object({
  keyword: searchKeyword(100),
});

export type BrandOptionsQuery = z.infer<typeof BrandOptionsQuerySchema>;

// 品牌列表：管理页分页（page/pageSize 默认 1/20、上限 100），关键字过滤口径同上。
// status：状态筛选（2026-10-28），缺省 = 全部（管理视角默认要看到停用档）；传值即按状态过滤
export const BrandListQuerySchema = BrandOptionsQuerySchema.extend(PageQuerySchema.shape).extend({
  status: brandStatusSchema.optional(),
});

export type BrandListQuery = z.infer<typeof BrandListQuerySchema>;

// 品牌引用明细（列表点「商品数」进抽屉）：分页拉该品牌下商品，字段只取辨认所需。
// 品牌不存在时服务端报 BRAND_NOT_FOUND（而不是空列表），避免抽屉静默空白。
export const BrandUsageQuerySchema = z.object({
  id: idField(),
  keyword: searchKeyword(100),
}).extend(PageQuerySchema.shape);

export type BrandUsageQuery = z.infer<typeof BrandUsageQuerySchema>;

export const BrandUsageRowSchema = z.object({
  id: idField(),
  code: z.string(),
  name: z.string(),
  spec: z.string().nullable(),
  status: productStatusSchema,
});

export type BrandUsageRow = z.infer<typeof BrandUsageRowSchema>;

export const BrandUsageResultSchema = z.object({
  list: z.array(BrandUsageRowSchema),
  total: countField('引用商品数'),
});

export type BrandUsageResult = z.infer<typeof BrandUsageResultSchema>;

// ---------------- 批量操作（列表多选 → 批量启停/删除，与商品/客户批量同构） ----------------

export const BrandBatchIdsSchema = z.object({
  ids: idListField({ max: 200, emptyMessage: '请先勾选品牌', maxMessage: '单次最多 200 个品牌' }),
});

export type BrandBatchIdsDto = z.infer<typeof BrandBatchIdsSchema>;

export const BrandBatchStatusSchema = z.object({
  ids: idListField({ max: 200, emptyMessage: '请先勾选品牌', maxMessage: '单次最多 200 个品牌' }),
  status: brandStatusSchema,
});

export type BrandBatchStatusDto = z.infer<typeof BrandBatchStatusSchema>;

// 批量删除结果：被商品引用的品牌跳过而非整批失败（与客户批量删除同语义）
export const BrandBatchDeleteResultSchema = z.object({
  deleted: countField('删除行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export type BrandBatchDeleteResult = z.infer<typeof BrandBatchDeleteResultSchema>;

// ---------------- 品牌合并（同义不同写法归一） ----------------

// 合并语义：把 source 品牌下所有商品的 brand_id 改挂到 target，再删 source。
// 方案 A：商品 search_text 不含品牌，故只需改 brand_id / 删 brand 行，无需重算 search_text。
// sourceVersion：合并会删除源品牌，带版本 CAS 防「打开合并弹窗期间源品牌被改名」后误删。
export const BrandMergeSchema = z.object({
  sourceId: idField(),
  targetId: idField(),
  sourceVersion: versionField(),
});

export type BrandMergeDto = z.infer<typeof BrandMergeSchema>;

export const BrandMergeResultSchema = z.object({
  sourceId: idField(),
  targetId: idField(),
  movedProducts: countField('迁移商品数'),
});

export type BrandMergeResult = z.infer<typeof BrandMergeResultSchema>;

// ---------------- 保存 ----------------

// 新建入参：不含 status——新建恒为启用（停用/启用走编辑或行内开关），
// 契约上不接受 status，避免"传了停用却建成启用"的静默不一致（2026-10-28）。
export const BrandSaveSchema = z.object({
  name: brandNameSchema,
  // 差量语义（api.md）：undefined = 不改动，显式 null = 清空。此前是 z.string().max(200)
  // .optional()，收不了 null，客户端把"清空备注"发成 undefined 就变成"不改动"——
  // 备注一旦填过就再也删不掉。nullableTextAreaField 同时补上剥不可见字符与 trim，并保留换行
  remark: nullableTextAreaField('备注', 200).optional(),
});

export type BrandSaveDto = z.infer<typeof BrandSaveSchema>;

// 编辑入参：在新建基础上加 id 与 status（status 缺省 = 不改动）
// version 必填（乐观锁）：调用方须回传列表/详情拿到的当前版本，服务端 CAS 比对，
// 版本不一致即拒（PRODUCT_BRAND_VERSION_CONFLICT），避免并发丢失更新
export const BrandUpdateSchema = BrandSaveSchema.extend({
  id: idField(),
  status: brandStatusSchema.optional(),
  version: versionField(),
});

export type BrandUpdateDto = z.infer<typeof BrandUpdateSchema>;

// ---------------- 品牌联想随手建（录商品表单） ----------------

export const BrandEnsureSchema = z.object({ name: brandNameSchema });

export type BrandEnsureDto = z.infer<typeof BrandEnsureSchema>;

export const BrandEnsureResultSchema = z.object({
  id: idField(),
  name: z.string().min(1, '品牌名称不能为空').max(50, '品牌名称最长 50 个字符'),
  /** true = 本次新建（记日志"品牌随手建"） */
  created: z.boolean(),
});

export type BrandEnsureResult = z.infer<typeof BrandEnsureResultSchema>;

// ---------------- 端点 ----------------

export const brandContracts = {
  brandList: defineEndpoint('POST', '/product/brand/list', {
    body: BrandListQuerySchema,
    response: PageResultSchema(BrandListRowSchema),
  }),
  brandCreate: defineEndpoint('POST', '/product/brand/create', {
    body: BrandSaveSchema,
    response: BrandDtoSchema,
  }),
  brandUpdate: defineEndpoint('POST', '/product/brand/update', {
    body: BrandUpdateSchema,
    response: BrandDtoSchema,
  }),
  brandDelete: defineEndpoint('POST', '/product/brand/delete', {
    body: BrandIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 品牌联想：按关键字查已有品牌（list 页用完整 brandList 亦可，此处供联想框）。
   *  返回全量（含停用，item 带 status）——停用品牌由前端灰显过滤，
   *  保证编辑"已挂停用品牌"的商品时选项不缺失、表单不被误清 */
  brandOptions: defineEndpoint('POST', '/product/brand/options', {
    body: BrandOptionsQuerySchema,
    response: z.object({
      list: z.array(BrandOptionSchema),
    }),
  }),
  brandEnsure: defineEndpoint('POST', '/product/brand/ensure', {
    body: BrandEnsureSchema,
    response: BrandEnsureResultSchema,
  }),
  // 品牌引用明细（列表点商品数 → 抽屉）：分页返回该品牌下商品
  brandUsage: defineEndpoint('POST', '/product/brand/usage', {
    body: BrandUsageQuerySchema,
    response: BrandUsageResultSchema,
  }),
  // 批量启停：只改品牌行 status/version，不影响历史商品引用
  brandBatchStatus: defineEndpoint('POST', '/product/brand/batch-status', {
    body: BrandBatchStatusSchema,
    response: z.object({ updated: countField('更新行数') }),
  }),
  // 批量删除：被引用品牌跳过并回报，其余删除
  brandBatchDelete: defineEndpoint('POST', '/product/brand/batch-delete', {
    body: BrandBatchIdsSchema,
    response: BrandBatchDeleteResultSchema,
  }),
  // 品牌合并：源品牌商品改挂目标后删除源品牌（同义写法归一）
  brandMerge: defineEndpoint('POST', '/product/brand/merge', {
    body: BrandMergeSchema,
    response: BrandMergeResultSchema,
  }),
};
