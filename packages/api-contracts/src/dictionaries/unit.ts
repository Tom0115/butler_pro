import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { requiredTextField, searchKeyword } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import { idField, idListField, versionField } from '../core/number-field.js';
import {
  BatchDeleteResultSchema,
  type BatchDeleteResult,
  BatchStatusResultSchema,
  type BatchStatusResult,
} from '../core/batch-result.js';
import { fieldList } from '../core/field-list.js';

// 单位（REQUIREMENTS 5.5）：与品牌同构的启停口径；展示序 = id 序（sortOrder 已砍）；文件内段序（backend.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点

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
  name: z.string().min(1, '单位名称不能为空').max(50, '单位名称最长 50 个字符'),
  status: unitStatusSchema,
  createdAt: z.string(),
  // 乐观锁版本号（与品牌同构）：编辑时随请求回传，服务端 CAS 比对后自增，防两名用户并发改同一单位造成「后写盖前写」（丢失更新；行内启停也是写路径）
  version: versionField(),
});

export type UnitDto = z.infer<typeof UnitDtoSchema>;

export const UnitIdSchema = z.object({
  id: idField(),
  // 乐观锁：必填——「看到即删」，版本不符拒 PRODUCT_UNIT_VERSION_CONFLICT（与 CategoryIdSchema/BrandDeleteSchema 同口径，
  // 2026-11-04 起不再允许缺省：可选就是静默关掉防护，坑 138）；删除仍非幂等——不存在报 UNIT_NOT_FOUND
  version: versionField(),
});
export type UnitIdDto = z.infer<typeof UnitIdSchema>;

// 单条详情：只按 id 取，不带筛选/分页参数——编辑冲突后「重新加载最新数据」用它，避免「那行只是被停用、当前筛选看不见」被误判成已删除
export const UnitDetailQuerySchema = z.object({
  id: idField(),
});

export type UnitDetailQuery = z.infer<typeof UnitDetailQuerySchema>;

// ---------------- 查询 ----------------

// 单位列表行：与 DTO 完全同形（2026-11-05 起不再带 productCount——与品牌一致，管理页不显示引用数、不提供引用明细抽屉）
export const UnitListRowSchema = UnitDtoSchema;

export type UnitListRow = z.infer<typeof UnitListRowSchema>;

// 单位列表：服务端分页（page/pageSize 默认 1/20、上限 100）+ 关键字 + 状态筛选；status 缺省 = 不过滤（管理视角默认「隐藏停用」由前端复选框控制，契约不设默认值）；分页让「隐藏停用 + 引用数」与品牌页同构，也让单位量增长后不再全量下发
export const UnitListQuerySchema = z
  .object({ keyword: searchKeyword(100) })
  .extend(PageQuerySchema.shape)
  .extend({ status: unitStatusSchema.optional() });

export type UnitListQuery = z.infer<typeof UnitListQuerySchema>;

// 单位下拉选项入参：默认只给启用；includeDisabled 放开停用；selectedIds 回填已挂停用的存量引用（§14）
export const UnitOptionsQuerySchema = z.object({
  includeDisabled: z.boolean().optional(),
  selectedIds: idListField({
    max: 200,
    emptyMessage: '回填 id 不能为空',
    maxMessage: '回填 id 最多 200 个',
  }).optional(),
});

export type UnitOptionsQuery = z.infer<typeof UnitOptionsQuerySchema>;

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

// 批量删除结果：被商品引用的单位跳过而非整批失败；不存在的行也进 skipped（批量口径幂等友好），单条删除仍是 NOT_FOUND 非幂等（backend.md「档案域写语义」）
export const UnitBatchDeleteResultSchema = BatchDeleteResultSchema;

export type UnitBatchDeleteResult = BatchDeleteResult;

// 批量启停结果：updated 是真正改了状态的行数；skipped 逐行说明「勾了却没改」的原因（already＝本来就是目标状态 / missing＝行已不存在），文案据此决定要不要让用户刷新列表
export const UnitBatchStatusResultSchema = BatchStatusResultSchema;

export type UnitBatchStatusResult = BatchStatusResult;

// ---------------- 保存 ----------------

// trim 防前后空格重档；大小写变体（kg/KG）由服务层忽略大小写预检拦截；上限导出给前端输入框用（maxlength）：不导出就得在表单里再抄一个 50，抄写必漂移
export const UNIT_NAME_MAX = TEXT_LIMITS.unitName;

const unitNameSchema = requiredTextField('单位名称', UNIT_NAME_MAX);

// 新建入参：不含 status——新建恒为启用（停用/启用走编辑或行内开关），契约上不接受 status，避免「传了停用却建成启用」的静默不一致（此前 create/update 共用一个 save schema，而服务层只落 name）
export const UnitCreateSchema = z.object({
  name: unitNameSchema,
});

export type UnitCreateDto = z.infer<typeof UnitCreateSchema>;

// 编辑入参：差量提交——name/status 都可缺省（缺省 = 不改动），两者至少给一个；version 必填（乐观锁）：调用方须回传列表拿到的当前版本，服务端 CAS 比对，版本不一致即拒（PRODUCT_UNIT_VERSION_CONFLICT）。
// 差量是必须的：只换令牌重发整份表单会静默覆盖别人刚改的字段（backend.md §12.1）；对象级 refine 让本 schema 只能作为终端使用（schema-tail-safety.test.ts 的 SEALED）
const UnitUpdateBodySchema = UnitCreateSchema.partial().extend({
  id: idField(),
  status: unitStatusSchema.optional(),
  version: versionField(),
});

export const UNIT_UPDATE_FIELDS = fieldList(UnitUpdateBodySchema, 'id', 'version');

export const UnitUpdateSchema = UnitUpdateBodySchema.refine(
  (v) => UNIT_UPDATE_FIELDS.some((k) => v[k] !== undefined),
  {
    message: '至少要提交一个要改动的字段',
    path: ['name'],
  },
);

export type UnitUpdateDto = z.infer<typeof UnitUpdateSchema>;

// ---------------- 端点 ----------------

export const unitContracts = {
  // 单位列表：分页 + 关键字 + 状态筛选（status 缺省 = 全部）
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
  // 单条详情：按 id 实取（编辑回填/冲突恢复用），与列表筛选、分页无关
  unitDetail: defineEndpoint('POST', '/product/unit/detail', {
    body: UnitDetailQuerySchema,
    response: UnitDtoSchema,
  }),
  unitDelete: defineEndpoint('POST', '/product/unit/delete', {
    body: UnitIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  // 录商品表单的单位下拉：返回全量（含停用，item 带 status），停用由前端灰显禁选（防表单误清）
  unitOptions: defineEndpoint('POST', '/product/unit/options', {
    body: UnitOptionsQuerySchema,
    response: z.object({
      list: z.array(UnitDtoSchema.pick({ id: true, name: true, status: true })),
    }),
  }),
  // 批量启停：只改单位行（status + version 自增），不动历史商品引用；逐行回报没改成的原因
  unitBatchStatus: defineEndpoint('POST', '/product/unit/batch-status', {
    body: UnitBatchStatusSchema,
    response: UnitBatchStatusResultSchema,
  }),
  // 批量删除：被商品引用的单位跳过并回报（reason 供前端分组提示），其余照删
  unitBatchDelete: defineEndpoint('POST', '/product/unit/batch-delete', {
    body: UnitBatchIdsSchema,
    response: UnitBatchDeleteResultSchema,
  }),
};
