import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../core/endpoint.js';
import { requiredTextField, searchKeyword } from '../core/text-field.js';
import { countField, idField, idListField, optionalVersionField, versionField } from '../core/number-field.js';
import {
  ArchiveBatchDeleteResultSchema,
  ArchiveUsageQuerySchema,
  ArchiveUsageResultSchema,
  type ArchiveBatchDeleteResult,
  type ArchiveUsageQuery,
  type ArchiveUsageResult,
  type ArchiveUsageRow,
} from './archive.js';

// ---------------------------------------------------------------------------
// 单位（REQUIREMENTS 5.5）：与品牌同构的启停口径；展示序 = id 序（sortOrder 已砍，2026-09-24）
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
// ---------------------------------------------------------------------------

// 单位状态：与品牌/分类同构——停用退出新建商品候选，历史商品单位显示不变
export const UNIT_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type UnitStatus = (typeof UNIT_STATUS)[keyof typeof UNIT_STATUS];

export const UNIT_STATUS_NAMES: Record<UnitStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// 状态 wire 枚举只此一份（零外部消费故不导出）：DTO 与保存入参引用同一实例
const unitStatusSchema = z.enum([UNIT_STATUS.ENABLED, UNIT_STATUS.DISABLED]);

// ---------------- DTO（读） ----------------

export const UnitDtoSchema = z.object({
  id: idField(),
  name: z.string().min(1, '单位名称不能为空').max(20, '单位名称最长 20 个字符'),
  status: unitStatusSchema,
  createdAt: z.string(),
  // 乐观锁版本号（2026-10-29 与品牌同构）：编辑时随请求回传，服务端 CAS 比对后自增，
  // 防两名用户并发改同一单位造成"后写盖前写"（丢失更新；行内启停也是写路径）
  version: versionField(),
});

export type UnitDto = z.infer<typeof UnitDtoSchema>;

export const UnitIdSchema = z.object({
  id: idField(),
  // 乐观锁：带上时「看到即删」，版本不符拒 PRODUCT_UNIT_VERSION_CONFLICT；
  // 不带则退化为无条件删除（兼容非 UI 调用方）。注意删除仍非幂等——不存在报 UNIT_NOT_FOUND，
  // 品牌幂等是历史例外而非全仓口径（api.md「档案域写语义」）
  version: optionalVersionField(),
});
export type UnitIdDto = z.infer<typeof UnitIdSchema>;

// ---------------- 查询 ----------------

// 单位列表行：档案字段 + 引用商品数（2026-10-29 与品牌对齐的引用可见性）：
// 删除/停用前先看到"有多少商品在用"，点数字进抽屉看明细（unitUsage）
export const UnitListRowSchema = UnitDtoSchema.extend({
  productCount: countField('引用商品数'),
});

export type UnitListRow = z.infer<typeof UnitListRowSchema>;

// 单位列表：服务端分页（page/pageSize 默认 1/20、上限 100）+ 关键字 + 状态筛选。
// status 缺省 = 不过滤（管理视角默认"隐藏停用"由前端复选框控制，契约不设默认值）；
// 分页是为了让"隐藏停用 + 引用数"与品牌页同构，也让单位量增长后不再全量下发
export const UnitListQuerySchema = z
  .object({ keyword: searchKeyword(100) })
  .extend(PageQuerySchema.shape)
  .extend({ status: unitStatusSchema.optional() });

export type UnitListQuery = z.infer<typeof UnitListQuerySchema>;

// 单位引用明细（列表点「商品数」进抽屉）：行/结果形状与品牌共用，单源在 master-data/archive.ts。
// 单位不存在时服务端报 UNIT_NOT_FOUND（而不是空列表），避免抽屉静默空白
export const UnitUsageQuerySchema = ArchiveUsageQuerySchema;

export type UnitUsageQuery = ArchiveUsageQuery;

export const UnitUsageResultSchema = ArchiveUsageResultSchema;

export type UnitUsageResult = ArchiveUsageResult;

// 引用明细行类型（前端抽屉列定义用；与品牌同形）
export type UnitUsageRow = ArchiveUsageRow;

// ---------------- 批量操作（列表多选 → 批量启停/删除，与品牌/商品/客户同构） ----------------

export const UnitBatchIdsSchema = z.object({
  ids: idListField({ max: 200, emptyMessage: '请先勾选单位', maxMessage: '单次最多 200 个单位' }),
});

export type UnitBatchIdsDto = z.infer<typeof UnitBatchIdsSchema>;

export const UnitBatchStatusSchema = z.object({
  ids: idListField({ max: 200, emptyMessage: '请先勾选单位', maxMessage: '单次最多 200 个单位' }),
  status: unitStatusSchema,
});

export type UnitBatchStatusDto = z.infer<typeof UnitBatchStatusSchema>;

// 批量删除结果：被商品引用的单位跳过而非整批失败；不存在的行也进 skipped（批量口径幂等友好），
// 单条删除仍是 NOT_FOUND 非幂等（api.md「档案域写语义」）
export const UnitBatchDeleteResultSchema = ArchiveBatchDeleteResultSchema;

export type UnitBatchDeleteResult = ArchiveBatchDeleteResult;

// ---------------- 保存 ----------------

// trim 防前后空格重档；大小写变体（kg/KG）由服务层忽略大小写预检拦截
// 上限导出给前端输入框用（maxlength）：不导出就得在表单里再抄一个 20，抄写必漂移
export const UNIT_NAME_MAX = 20;

const unitNameSchema = requiredTextField('单位名称', UNIT_NAME_MAX);

// 新建入参：不含 status——新建恒为启用（停用/启用走编辑或行内开关），
// 契约上不接受 status，避免"传了停用却建成启用"的静默不一致（2026-10-29，
// 此前 create/update 共用一个 save schema，而服务层只落 name）
export const UnitCreateSchema = z.object({
  name: unitNameSchema,
});

export type UnitCreateDto = z.infer<typeof UnitCreateSchema>;

// 编辑入参：在新建基础上加 id 与 status（status 缺省 = 不改动）；
// version 必填（乐观锁）：调用方须回传列表拿到的当前版本，服务端 CAS 比对，
// 版本不一致即拒（PRODUCT_UNIT_VERSION_CONFLICT），避免并发丢失更新
export const UnitUpdateSchema = UnitCreateSchema.extend({
  id: idField(),
  status: unitStatusSchema.optional(),
  version: versionField(),
});

export type UnitUpdateDto = z.infer<typeof UnitUpdateSchema>;

// ---------------- 端点 ----------------

export const unitContracts = {
  // 单位列表：分页 + 关键字 + 状态筛选（status 缺省 = 全部），行内含 productCount（引用可见性）
  unitList: defineEndpoint('POST', '/product/unit/list', {
    body: UnitListQuerySchema,
    response: PageResultSchema(UnitListRowSchema),
  }),
  unitCreate: defineEndpoint('POST', '/product/unit/create', {
    body: UnitCreateSchema,
    response: UnitDtoSchema,
  }),
  unitUpdate: defineEndpoint('POST', '/product/unit/update', {
    body: UnitUpdateSchema,
    response: UnitDtoSchema,
  }),
  unitDelete: defineEndpoint('POST', '/product/unit/delete', {
    body: UnitIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  // 录商品表单的单位下拉：返回全量（含停用，item 带 status），停用由前端灰显禁选（防表单误清）
  unitOptions: defineEndpoint('POST', '/product/unit/options', {
    response: z.object({
      list: z.array(UnitDtoSchema.pick({ id: true, name: true, status: true })),
    }),
  }),
  // 引用明细（列表点「商品数」进抽屉）：分页返回该单位下商品；单位不存在报 UNIT_NOT_FOUND
  unitUsage: defineEndpoint('POST', '/product/unit/usage', {
    body: UnitUsageQuerySchema,
    response: UnitUsageResultSchema,
  }),
  // 批量启停：只改单位行（status + version 自增），不动历史商品引用
  unitBatchStatus: defineEndpoint('POST', '/product/unit/batch-status', {
    body: UnitBatchStatusSchema,
    response: z.object({ updated: countField('更新行数') }),
  }),
  // 批量删除：被商品引用的单位跳过并回报（reason 供前端分组提示），其余照删
  unitBatchDelete: defineEndpoint('POST', '/product/unit/batch-delete', {
    body: UnitBatchIdsSchema,
    response: UnitBatchDeleteResultSchema,
  }),
};
