import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { nameField, searchKeyword } from '../core/text-field.js';
import { idField, nullableIdField, ID_MAX } from '../core/number-field.js';

// ---------------------------------------------------------------------------
// 商品分类（REQUIREMENTS 5.6）：多级树、5 级封顶，同父级下名称唯一；
// 深度/防环由服务端在建档与移动时强校验，契约不表达层级
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
// ---------------------------------------------------------------------------

// 分类树最大深度（1~5 级）：一级=1，最深五级
export const CATEGORY_MAX_LEVEL = 5;

// 同级拖拽排序单次提交的 id 上限（2026-10-26 zod 收口）。排序是"该父级下全量同级 id
// 一起发"的整表操作，同级数量本身没有业务上限，数组无 max 就等于允许单请求塞任意长
// 列表。500 远超一家店的实际同级数量（通常几十个），超出说明数据组织有问题该先分层。
export const CATEGORY_SORT_IDS_MAX = 500;

// 同级显示排序号：非负整数、不超安全范围（DTO 出参与保存入参共用同一实例）
const categorySortOrderSchema = z
  .number({ message: '排序须为数字' })
  .int('排序须为整数')
  .min(0, '排序不能为负')
  .max(ID_MAX, '排序超出范围');

// ---------------- DTO（读） ----------------

// 平铺节点：parentId = null 为一级；前端按 parentId 组树（分类无启停态）
export const CategoryNodeSchema = z.object({
  id: idField(),
  parentId: nullableIdField(),
  name: z.string().min(1, '分类名称不能为空').max(50, '分类名称最长 50 个字符'),
  sortOrder: categorySortOrderSchema,
});

export type CategoryNode = z.infer<typeof CategoryNodeSchema>;

export const CategoryIdSchema = z.object({
  id: idField(),
});
export type CategoryIdDto = z.infer<typeof CategoryIdSchema>;

// ---------------- 查询 ----------------

// 与 brand/unit 查询同口径：关键字限长 100（master-data-keyword.test.ts 对拍锁一致）
export const CategoryTreeQuerySchema = z.object({
  keyword: searchKeyword(100),
});

export type CategoryTreeQuery = z.infer<typeof CategoryTreeQuerySchema>;

// ---------------- 保存 ----------------

export const CategorySaveSchema = z.object({
  name: nameField('分类', 50),
  parentId: nullableIdField(), // null = 一级分类
  // 同级内显示排序；缺省 = 追加同级末位（服务端同级 max+1）
  sortOrder: categorySortOrderSchema.optional(),
});

export type CategorySaveDto = z.infer<typeof CategorySaveSchema>;

export const CategoryUpdateSchema = CategorySaveSchema.extend({ id: idField() });

export type CategoryUpdateDto = z.infer<typeof CategoryUpdateSchema>;

// 同级拖拽排序：ids = 该父级下排序后的全量同级 id（按新顺序）
export const CategorySortSchema = z.object({
  parentId: nullableIdField(),
  ids: z
    .array(idField())
    .min(1, '排序列表不能为空')
    .max(CATEGORY_SORT_IDS_MAX, `一次最多排序 ${CATEGORY_SORT_IDS_MAX} 个分类`),
});

export type CategorySortDto = z.infer<typeof CategorySortSchema>;

// ---------------- 端点 ----------------

export const categoryContracts = {
  categoryTree: defineEndpoint('POST', '/product/category/tree', {
    body: CategoryTreeQuerySchema,
    response: z.object({ list: z.array(CategoryNodeSchema) }),
  }),
  categoryCreate: defineEndpoint('POST', '/product/category/create', {
    body: CategorySaveSchema,
    response: CategoryNodeSchema,
  }),
  categoryUpdate: defineEndpoint('POST', '/product/category/update', {
    body: CategoryUpdateSchema,
    response: CategoryNodeSchema,
  }),
  categorySort: defineEndpoint('POST', '/product/category/sort', {
    body: CategorySortSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  categoryDelete: defineEndpoint('POST', '/product/category/delete', {
    body: CategoryIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
