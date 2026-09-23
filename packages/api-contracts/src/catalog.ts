import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

// ---------------------------------------------------------------------------
// 基础资料：品牌 / 单位（表结构见 REQUIREMENTS 5.5；删除保护见规则 F2）
// 小集合全量列表不分页；被商品引用的删除由应用层拦截（规则 F2）
// ---------------------------------------------------------------------------

/** 品牌状态：停用 = 退出新建商品候选与随手建；历史商品引用不受影响（封闭小集合，DB 层 Prisma enum） */
export const BRAND_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type BrandStatus = (typeof BRAND_STATUS)[keyof typeof BRAND_STATUS];

/** 品牌状态中文映射（前端展示用） */
export const BRAND_STATUS_NAMES: Record<BrandStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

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

/** 单位状态：与品牌/分类同构——停用退出新建商品候选，历史商品单位显示不变 */
export const UNIT_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type UnitStatus = (typeof UNIT_STATUS)[keyof typeof UNIT_STATUS];

/** 单位状态中文映射（前端展示用） */
export const UNIT_STATUS_NAMES: Record<UnitStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

export const BrandDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
  status: z.enum(['enabled', 'disabled']),
  sortOrder: z.number().int(),
  remark: z.string().nullable(),
  createdAt: z.string(),
});

export type BrandDto = z.infer<typeof BrandDtoSchema>;

export const BrandListQuerySchema = z.object({
  keyword: z.string().optional(),
});

export type BrandListQuery = z.infer<typeof BrandListQuerySchema>;

export const BrandSaveSchema = z.object({
  // trim 防前后空格重档；大小写不同变体的重档由服务层忽略大小写预检拦截
  name: z.string().trim().min(1, '请输入品牌名称').max(50),
  /** 显示排序；缺省 = 追加末位（服务端 max+1） */
  sortOrder: z.number().int().optional(),
  /** 仅编辑有效（undefined = 不改动）；新建恒为启用 */
  status: z.enum(['enabled', 'disabled']).optional(),
  remark: z.string().max(200).optional(),
});

export type BrandSaveDto = z.infer<typeof BrandSaveSchema>;

export const BrandUpdateSchema = BrandSaveSchema.extend({ id: z.number().int() });

export type BrandUpdateDto = z.infer<typeof BrandUpdateSchema>;

export const BrandIdSchema = z.object({ id: z.number().int() });
export type BrandIdDto = z.infer<typeof BrandIdSchema>;

export const UnitDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
  status: z.enum(['enabled', 'disabled']),
  sortOrder: z.number().int(),
  createdAt: z.string(),
});

export type UnitDto = z.infer<typeof UnitDtoSchema>;

export const UnitListQuerySchema = z.object({
  keyword: z.string().optional(),
});

export type UnitListQuery = z.infer<typeof UnitListQuerySchema>;

// trim 防前后空格重档；大小写变体（kg/KG）由服务层忽略大小写预检拦截
export const UnitSaveSchema = z.object({
  name: z.string().trim().min(1, '请输入单位名称').max(20),
  /** 仅编辑有效（undefined = 不改动）；新建恒为启用 */
  status: z.enum(['enabled', 'disabled']).optional(),
});

export type UnitSaveDto = z.infer<typeof UnitSaveSchema>;

export const UnitUpdateSchema = UnitSaveSchema.extend({ id: z.number().int() });

export type UnitUpdateDto = z.infer<typeof UnitUpdateSchema>;

export const UnitIdSchema = z.object({ id: z.number().int() });
export type UnitIdDto = z.infer<typeof UnitIdSchema>;

// ---------------------------------------------------------------------------
// 商品分类：多级树、5 级封顶（REQUIREMENTS 5.6），同父级下名称唯一；表结构见 5.6
// 深度/防环由服务端在建档与移动时强校验，契约不表达层级
// ---------------------------------------------------------------------------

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

export const CategoryTreeQuerySchema = z.object({
  keyword: z.string().optional(),
});

export type CategoryTreeQuery = z.infer<typeof CategoryTreeQuerySchema>;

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

export const CategoryIdSchema = z.object({ id: z.number().int() });
export type CategoryIdDto = z.infer<typeof CategoryIdSchema>;

export const catalogContracts = {
  brandList: defineEndpoint('POST', '/product/brand/list', {
    body: BrandListQuerySchema,
    response: z.object({ list: z.array(BrandDtoSchema) }),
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

  unitList: defineEndpoint('POST', '/product/unit/list', {
    body: UnitListQuerySchema,
    response: z.object({ list: z.array(UnitDtoSchema) }),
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
    body: UnitIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),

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
