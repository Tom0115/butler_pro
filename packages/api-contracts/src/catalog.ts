import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

// ---------------------------------------------------------------------------
// 基础资料：品牌 / 单位（表结构见 REQUIREMENTS 5.5；删除保护见规则 F2）
// 小集合全量列表不分页；被商品引用的删除在 M2 商品表落地后由应用层拦截（规则 F2）
// ---------------------------------------------------------------------------

export const BrandDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
  remark: z.string().nullable(),
  createdAt: z.string(),
});

export type BrandDto = z.infer<typeof BrandDtoSchema>;

export const BrandListQuerySchema = z.object({
  keyword: z.string().optional(),
});

export type BrandListQuery = z.infer<typeof BrandListQuerySchema>;

export const BrandSaveSchema = z.object({
  name: z.string().min(1, '请输入品牌名称').max(50),
  remark: z.string().max(200).optional(),
});

export type BrandSaveDto = z.infer<typeof BrandSaveSchema>;

export const BrandIdSchema = z.object({ id: z.number().int() });
export type BrandIdDto = z.infer<typeof BrandIdSchema>;

export const UnitDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
  sortOrder: z.number(),
  createdAt: z.string(),
});

export type UnitDto = z.infer<typeof UnitDtoSchema>;

export const UnitListQuerySchema = z.object({
  keyword: z.string().optional(),
});

export type UnitListQuery = z.infer<typeof UnitListQuerySchema>;

export const UnitSaveSchema = z.object({
  name: z.string().min(1, '请输入单位名称').max(20),
});

export type UnitSaveDto = z.infer<typeof UnitSaveSchema>;

export const UnitIdSchema = z.object({ id: z.number().int() });
export type UnitIdDto = z.infer<typeof UnitIdSchema>;

// ---------------------------------------------------------------------------
// 商品分类：两级封顶（大类→小类），同父级下名称唯一；表结构见 REQUIREMENTS 5.6
// ---------------------------------------------------------------------------

/** 树节点：children 仅一层（前端据此渲染级联/树形） */
export const CategoryNodeSchema: z.ZodType<{
  id: number;
  name: string;
  sortOrder: number;
  children: Array<{
    id: number;
    name: string;
    sortOrder: number;
  }>;
}> = z.lazy(() =>
  z.object({
    id: z.number(),
    name: z.string(),
    sortOrder: z.number(),
    children: z.array(
      z.object({
        id: z.number(),
        name: z.string(),
        sortOrder: z.number(),
      }),
    ),
  }),
);

export type CategoryNode = {
  id: number;
  name: string;
  sortOrder: number;
  children: Array<{ id: number; name: string; sortOrder: number }>;
};

export const CategoryTreeQuerySchema = z.object({
  keyword: z.string().optional(),
});

export type CategoryTreeQuery = z.infer<typeof CategoryTreeQuerySchema>;

export const CategorySaveSchema = z.object({
  name: z.string().min(1, '请输入分类名称').max(50),
  parentId: z.number().int().nullable(), // null = 一级大类
  sortOrder: z.number().int().optional(),
});

export type CategorySaveDto = z.infer<typeof CategorySaveSchema>;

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
    body: BrandSaveSchema.extend({ id: z.number().int() }),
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
    body: UnitSaveSchema.extend({ id: z.number().int() }),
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
    body: CategorySaveSchema.extend({ id: z.number().int() }),
    response: CategoryNodeSchema,
  }),
  categoryDelete: defineEndpoint('POST', '/product/category/delete', {
    body: CategoryIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
