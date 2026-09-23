import { z } from 'zod';
import { defineEndpoint } from '../endpoint.js';

// ---------------------------------------------------------------------------
// 商品分类（REQUIREMENTS 5.6）：多级树、5 级封顶，同父级下名称唯一；
// 深度/防环由服务端在建档与移动时强校验，契约不表达层级
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
// ---------------------------------------------------------------------------

/** 分类状态：与品牌同理——停用分类在级联候选中灰显不可选，历史商品分类显示不变 */
export const CATEGORY_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type CategoryStatus = (typeof CATEGORY_STATUS)[keyof typeof CATEGORY_STATUS];

/** 分类状态中文映射（前端展示用） */
export const CATEGORY_STATUS_NAMES: Record<CategoryStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// ---------------- DTO（读） ----------------

/** 分类树最大深度（1~5 级）：一级=1，最深五级 */
export const CATEGORY_MAX_LEVEL = 5;

/** 平铺节点：parentId = null 为一级；前端按 parentId 组树 */
export const CategoryNodeSchema = z.object({
  id: z.number(),
  parentId: z.number().nullable(),
  name: z.string(),
  status: z.enum(['enabled', 'disabled']),
  sortOrder: z.number(),
});

export type CategoryNode = z.infer<typeof CategoryNodeSchema>;

export const CategoryIdSchema = z.object({ id: z.number().int() });
export type CategoryIdDto = z.infer<typeof CategoryIdSchema>;

// ---------------- 查询 ----------------

export const CategoryTreeQuerySchema = z.object({
  keyword: z.string().optional(),
});

export type CategoryTreeQuery = z.infer<typeof CategoryTreeQuerySchema>;

// ---------------- 保存 ----------------

export const CategorySaveSchema = z.object({
  name: z.string().trim().min(1, '请输入分类名称').max(50),
  parentId: z.number().int().nullable(), // null = 一级分类
  /** 同级内显示排序；缺省 = 追加同级末位（服务端同级 max+1） */
  sortOrder: z.number().int().optional(),
  /** 仅编辑有效（undefined = 不改动）；新建恒为启用 */
  status: z.enum(['enabled', 'disabled']).optional(),
});

export type CategorySaveDto = z.infer<typeof CategorySaveSchema>;

export const CategoryUpdateSchema = CategorySaveSchema.extend({ id: z.number().int() });

export type CategoryUpdateDto = z.infer<typeof CategoryUpdateSchema>;

/** 同级拖拽排序：ids = 该父级下排序后的全量同级 id（按新顺序） */
export const CategorySortSchema = z.object({
  parentId: z.number().int().nullable(),
  ids: z.array(z.number().int()).min(1),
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
