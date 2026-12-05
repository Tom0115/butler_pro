import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { requiredTextField } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import { idField, nullableIdField, versionField } from '../core/number-field.js';

// ---------------- 常量 ----------------

export const CATEGORY_MAX_LEVEL = 5;

export const CATEGORY_NAME_MAX = TEXT_LIMITS.categoryName;

export const CATEGORY_PATH_MAX =
  CATEGORY_MAX_LEVEL * CATEGORY_NAME_MAX + (CATEGORY_MAX_LEVEL - 1) * 3;

export const CATEGORY_SORT_ORDER_MAX = 1_000_000;

const categorySortOrderSchema = z
  .number({ message: '排序须为数字' })
  .int('排序须为整数')
  .min(0, '排序不能为负')
  .max(CATEGORY_SORT_ORDER_MAX, `排序超出范围（最大 ${CATEGORY_SORT_ORDER_MAX}）`);

const categoryNameSchema = requiredTextField('分类名称', CATEGORY_NAME_MAX);

// ---------------- DTO（读） ----------------

export const CategoryNodeDtoSchema = z.object({
  id: idField(),
  parentId: nullableIdField(),
  name: z.string(),
  sortOrder: categorySortOrderSchema,
  version: versionField(),
});

export type CategoryNodeDto = z.infer<typeof CategoryNodeDtoSchema>;

// ---------------- 保存 ----------------

export const CategorySaveSchema = z.strictObject({
  name: categoryNameSchema,
  parentId: nullableIdField(),
});

export type CategorySaveDto = z.infer<typeof CategorySaveSchema>;

export const CategoryUpdateSchema = z
  .strictObject({
    name: categoryNameSchema.optional(),
    parentId: nullableIdField().optional(),
    id: idField(),
    version: versionField(),
  })
  .refine((v) => v.name !== undefined || v.parentId !== undefined, {
    message: '至少要提交一个要改动的字段',
    path: ['name'],
  });

export type CategoryUpdateDto = z.infer<typeof CategoryUpdateSchema>;

// ---------------- 命令体（删除） ----------------

export const CategoryDeleteSchema = z.strictObject({
  id: idField(),
  version: versionField(),
});
export type CategoryDeleteDto = z.infer<typeof CategoryDeleteSchema>;

// ---------------- 端点 ----------------

export const categoryContracts = {
  categoryTree: defineEndpoint('POST', '/product/category/tree', {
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
    body: CategoryDeleteSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
