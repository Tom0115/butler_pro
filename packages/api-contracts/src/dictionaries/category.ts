import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { requiredTextField } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import { idField, nullableIdField, versionField } from '../core/number-field.js';

// 商品分类（REQUIREMENTS 5.6）：多级树、5 级封顶，同父级下归一后名称唯一（nameNorm = normalizeForDup，DB 以部分唯一索引强制）；深度/防环由服务端在建档与移动时强校验，契约不表达层级；文件内段序（backend.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点

// 分类树最大深度（1~5 级）：一级=1，最深五级
export const CATEGORY_MAX_LEVEL = 5;

export const CATEGORY_NAME_MAX = TEXT_LIMITS.categoryName;

export const CATEGORY_PATH_MAX =
  CATEGORY_MAX_LEVEL * CATEGORY_NAME_MAX + (CATEGORY_MAX_LEVEL - 1) * 3;

// 排序号上界：列是 integer，正常新建/换父取「同级 max+1」（append-only 不重排）；到 100 万先同级归一 1..n 再落 n+1，远离 int4 溢出（溢出是 P2020、guardDb 映射不到 → 500）
export const CATEGORY_SORT_ORDER_MAX = 1_000_000;

// 同级显示排序号：非负整数、不超列类型范围（DTO 出参与保存入参共用同一实例）
const categorySortOrderSchema = z
  .number({ message: '排序须为数字' })
  .int('排序须为整数')
  .min(0, '排序不能为负')
  .max(CATEGORY_SORT_ORDER_MAX, `排序超出范围（最大 ${CATEGORY_SORT_ORDER_MAX}）`);

// ---------------- DTO（读） ----------------

// 平铺节点：parentId = null 为一级；前端按 parentId 组树（分类无启停态）
export const CategoryNodeDtoSchema = z.object({
  id: idField(),
  parentId: nullableIdField(),
  name: z.string().min(1, '分类名称不能为空').max(TEXT_LIMITS.categoryName, `分类名称最长 ${TEXT_LIMITS.categoryName} 个字符`),
  sortOrder: categorySortOrderSchema,
  // 乐观锁版本号（与品牌/单位同口径）：编辑时随请求回传，服务端在结构锁内比对后自增，防并发编辑后保存者静默覆盖前者（A 改名 → B 的旧表单只改上级却把 name 一起写回）；只管「身份 + 命名 + 归属」（name/parentId），sortOrder 是组内相对位置、由服务端在建档/移动时 append=max+1 维护，不进这把行级令牌
  version: versionField(),
});

export type CategoryNodeDto = z.infer<typeof CategoryNodeDtoSchema>;

// 删除入参：id + 必填的乐观锁版本——「看到即删」，用户点删除的那棵树若已被他人改名/移动就版本不符即拒（PRODUCT_CATEGORY_VERSION_CONFLICT），让他刷新看当下状态再决定，而不是删掉一份已经不是他看到的数据；此前可选等于静默关掉防护（不带版本就不校验），可选只给测试与将来的人工调用留了条无须负责的路；品牌/单位 BrandDeleteSchema/UnitIdSchema 2026-11-04 起同口径必填（删除不可逆，统一不给缺省口子），分类删除只有一个入口
export const CategoryIdSchema = z.object({
  id: idField(),
  version: versionField(),
});
export type CategoryIdDto = z.infer<typeof CategoryIdSchema>;

// ---------------- 查询 ----------------

// 分类树无入参（已移除 keyword）：按名过滤会把中间层裁掉——父级不在结果集里，前端按 parentId 组树时整枝凭空消失，「平铺返回 + 前端组树」与「服务端按名过滤」互斥；分类量级 <100，面板搜索由前端内存过滤（NTree 的 pattern）承担，保留空对象 body 只为维持「POST 一律带 body schema」的协议形态（与 report.dashboard 同款）
export const CategoryTreeQuerySchema = z.object({});

export type CategoryTreeQuery = z.infer<typeof CategoryTreeQuerySchema>;

// ---------------- 保存 ----------------

export const CategorySaveSchema = z.object({
  name: requiredTextField('分类名称', TEXT_LIMITS.categoryName),
  // null = 一级分类；必须是「可空但必填」（nullable 而非 optional）——本 schema 被 CategoryUpdateSchema 复用，放宽成 optional 后编辑时省略 parentId 会被当成 null、静默把分类移到一级（比 422 难查得多），要放宽只能另建新建专用 schema
  parentId: nullableIdField(),
});

export type CategorySaveDto = z.infer<typeof CategorySaveSchema>;

// 编辑入参（2026-11-06 起改差量，与品牌/单位同口径）：只提交**真正要改的字段**，无关字段一律不发。
// - name 改 optional：只挪上级时不该被迫回传 name——否则「冲突 → 重取版本 → 重发」会把别人改过的名字盖回去（全量回写 = 合法覆盖）。
// - parentId 用「可空 + 可缺省」三态（与 nullableTextField().optional() 同一套约定）：undefined = 不改，null = 移到一级，数字 = 换父。
//   服务层必须显式区分 undefined 与 null（`dto.parentId !== undefined ? 转换 : before.parentId`），`?? null` 会让省略被当成「移到一级」。
// - 不收 sortOrder：位置是组内相对顺序、由服务端在建档/移动时 append=max+1 维护；行级令牌只守身份+命名+归属。
// - 不再复用 CategorySaveSchema：它的 parentId 是「可空但必填」，在上面放宽成 optional 会污染新建语义（省略=移级）；另建一份终端 schema，跨字段校验落在这里。
export const CategoryUpdateSchema = z
  .object({
    name: requiredTextField('分类名称', TEXT_LIMITS.categoryName).optional(),
    parentId: nullableIdField().optional(),
    id: idField(),
    version: versionField(),
  })
  .refine((v) => v.name !== undefined || v.parentId !== undefined, {
    message: '至少要提交一个要改动的字段',
    path: ['name'],
  });

export type CategoryUpdateDto = z.infer<typeof CategoryUpdateSchema>;

// ---------------- 端点 ----------------

export const categoryContracts = {
  categoryTree: defineEndpoint('POST', '/product/category/tree', {
    body: CategoryTreeQuerySchema,
    response: z.object({ list: z.array(CategoryNodeDtoSchema) }),
  }),
  categoryCreate: defineEndpoint('POST', '/product/category/create', {
    body: CategorySaveSchema,
    response: CategoryNodeDtoSchema,
  }),
  categoryUpdate: defineEndpoint('POST', '/product/category/update', {
    body: CategoryUpdateSchema,
    response: CategoryNodeDtoSchema,
  }),
  categoryDelete: defineEndpoint('POST', '/product/category/delete', {
    body: CategoryIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
