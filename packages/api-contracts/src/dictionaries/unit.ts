import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { requiredTextField, searchKeyword } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import {
  idField,
  idListField,
  versionField,
} from '../core/number-field.js';
import {
  BatchDeleteResultSchema,
  BatchStatusResultSchema,
  type BatchDeleteResult,
  type BatchStatusResult,
} from '../core/batch-result.js';
import { fieldList } from '../core/field-list.js';

// 单位（REQUIREMENTS 5.4）：与品牌同构的启停/批量口径；不做备注/创建人/检索词；文件内段序（backend.md 约定）：常量 → DTO（读）→ 查询 → 批量 → 保存 → 详情/删除命令体 → 端点

/** 单位状态：与品牌/分类同构——停用退出新建商品候选，历史商品单位显示不变（封闭小集合，DB 层 Prisma enum） */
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

// 单位名输入规则只此一份：保存入参用（名域工厂：剥不可见字符 + trim 防重档；大小写变体（kg/KG）的重档由服务层忽略大小写查重拦截）；上限导出给前端输入框用（maxlength），别再在页面里抄字面量
export const UNIT_NAME_MAX = TEXT_LIMITS.unitName;

const unitNameSchema = requiredTextField('单位名称', UNIT_NAME_MAX);

// ---------------- DTO（读） ----------------

export const UnitDtoSchema = z.object({
  id: idField(),
  name: z.string(),
  status: unitStatusSchema,
  createdAt: z.string(),
  // 乐观锁版本号（与品牌同构）：编辑时随请求回传，服务端 CAS 比对后自增，防两名用户并发改同一单位造成「后写盖前写」（丢失更新；行内启停也是写路径）
  version: versionField(),
});

export type UnitDto = z.infer<typeof UnitDtoSchema>;

// 单位列表行：与 DTO 完全同形（2026-11-05 起不再带 productCount——与品牌一致，管理页不显示引用数、不提供引用明细抽屉）
export const UnitListRowSchema = UnitDtoSchema;

export type UnitListRow = z.infer<typeof UnitListRowSchema>;

// ---------------- 查询 ----------------

// 单位列表：服务端分页（page/pageSize 默认 1/20、上限 100）+ 关键字 + 状态筛选；status 缺省 = 不过滤（管理视角默认「隐藏停用」由前端复选框控制，契约不设默认值）
export const UnitListQuerySchema = PageQuerySchema.extend({
  keyword: searchKeyword(),
  status: unitStatusSchema.optional(),
});

export type UnitListQuery = z.infer<typeof UnitListQuerySchema>;

// ---------------- 批量操作（列表多选 → 批量启停/删除，与品牌/商品/客户同构） ----------------

export const UnitBatchIdsSchema = z.strictObject({
  ids: idListField({ max: 200, emptyMessage: '请先勾选单位', maxMessage: '单次最多 200 个单位' }),
});

export type UnitBatchIdsDto = z.infer<typeof UnitBatchIdsSchema>;

export const UnitBatchStatusSchema = z.strictObject({
  ids: idListField({ max: 200, emptyMessage: '请先勾选单位', maxMessage: '单次最多 200 个单位' }),
  status: unitStatusSchema,
});

export type UnitBatchStatusDto = z.infer<typeof UnitBatchStatusSchema>;

// 批量启停结果：updated 是真正改了状态的行数；skipped 逐行说明「勾了却没改」的原因（already＝本来就是目标状态 / missing＝行已不存在），文案据此决定要不要让用户刷新列表；形状与品牌域共用，单源在 core/batch-result.ts
export const UnitBatchStatusResultSchema = BatchStatusResultSchema;

export type UnitBatchStatusResult = BatchStatusResult;

// 批量删除结果：被商品引用的单位跳过而非整批失败；不存在的行也进 skipped（批量口径幂等友好），单条删除仍是 NOT_FOUND 非幂等（backend.md「档案域写语义」）；形状与品牌域共用，单源在 core/batch-result.ts
export const UnitBatchDeleteResultSchema = BatchDeleteResultSchema;

export type UnitBatchDeleteResult = BatchDeleteResult;

// ---------------- 保存 ----------------

// 新建入参：不含 status——新建恒为启用（停用/启用走编辑或行内开关），契约上不接受 status，避免「传了停用却建成启用」的静默不一致
export const UnitSaveSchema = z.strictObject({
  name: unitNameSchema,
});

export type UnitSaveDto = z.infer<typeof UnitSaveSchema>;

export const UNIT_SAVE_FIELDS = fieldList(UnitSaveSchema);

// 编辑入参：差量提交——name/status 都可缺省（缺省 = 不改动），两者至少给一个；version 必填（乐观锁）：调用方须回传列表拿到的当前版本，服务端 CAS 比对，版本不一致即拒（DICTIONARY_UNIT_VERSION_CONFLICT）。
// 差量是必须的：只换令牌重发整份表单会静默覆盖别人刚改的字段（backend.md §12.1）；对象级 refine 让本 schema 只能作为终端使用（schema-tail-safety.test.ts 的 SEALED）
const UnitUpdateBodySchema = UnitSaveSchema.partial().extend({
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

// ---------------- 详情 / 删除命令体（命名规约与 customer/brand 同口径：Id = 裸 id 详情读体，Delete = id + version 删除体） ----------------

// 单条详情：只按 id 取，不带筛选/分页参数——编辑冲突后「重新加载最新数据」用它，避免「那行只是被停用、当前筛选看不见」被误判成已删除；单位不存在报 UNIT_NOT_FOUND
export const UnitIdSchema = z.object({
  id: idField(),
});

export type UnitIdDto = z.infer<typeof UnitIdSchema>;

// 乐观锁：必填——「看到即删」，版本不符拒 DICTIONARY_UNIT_VERSION_CONFLICT（与 BrandDeleteSchema 同口径，
// 2026-11-04 起不再允许缺省：可选就是静默关掉防护，坑 138）；删除仍非幂等——不存在报 UNIT_NOT_FOUND
export const UnitDeleteSchema = z.strictObject({
  id: idField(),
  version: versionField(),
});
export type UnitDeleteDto = z.infer<typeof UnitDeleteSchema>;

// ---------------- 端点 ----------------

export const unitContracts = {
  // 单位列表：分页 + 关键字 + 状态筛选（status 缺省 = 全部）
  unitList: defineEndpoint('POST', '/product/unit/list', {
    body: UnitListQuerySchema,
    response: PageResultSchema(UnitListRowSchema),
  }),
  // 单位下拉（录商品表单）：无入参（2026-11-25 起零参端点一律省略 body）恒全量（含停用，item 带 status）——停用单位由前端灰显禁选（编辑「已挂停用单位」的商品时选项不缺失、表单不被误清）；单位无检索词（不做拼音），服务端按 id 升序返回保持预置单位顺序
  unitOptions: defineEndpoint('POST', '/product/unit/options', {
    response: z.object({
      list: z.array(UnitDtoSchema.pick({ id: true, name: true, status: true })),
    }),
  }),
  unitCreate: defineEndpoint('POST', '/product/unit/create', {
    body: UnitSaveSchema,
    response: UnitDtoSchema,
  }),
  unitUpdate: defineEndpoint('POST', '/product/unit/update', {
    body: UnitUpdateSchema,
    response: UnitDtoSchema,
  }),
  unitDelete: defineEndpoint('POST', '/product/unit/delete', {
    body: UnitDeleteSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  // 批量删除：被商品引用的单位跳过并回报（reason 供前端分组提示），其余照删
  unitBatchDelete: defineEndpoint('POST', '/product/unit/batch-delete', {
    body: UnitBatchIdsSchema,
    response: UnitBatchDeleteResultSchema,
  }),
  // 批量启停：只改单位行（status + version 自增），不动历史商品引用；逐行回报没改成的原因
  unitBatchStatus: defineEndpoint('POST', '/product/unit/batch-status', {
    body: UnitBatchStatusSchema,
    response: UnitBatchStatusResultSchema,
  }),
  // 单条详情：按 id 实取（编辑回填/冲突恢复用），与列表筛选、分页无关
  unitDetail: defineEndpoint('POST', '/product/unit/detail', {
    body: UnitIdSchema,
    response: UnitDtoSchema,
  }),
};
