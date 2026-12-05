import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { nullableTextAreaField, requiredTextField, searchKeyword } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import { idField, idListField, versionField } from '../core/number-field.js';
import { BatchDeleteResultSchema, BatchStatusResultSchema } from '../core/batch-result.js';
import { fieldList } from '../core/field-list.js';

// ---------------- 常量 ----------------

export const BRAND_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type BrandStatus = (typeof BRAND_STATUS)[keyof typeof BRAND_STATUS];

export const BRAND_STATUS_NAMES: Record<BrandStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

const brandStatusSchema = z.enum([BRAND_STATUS.ENABLED, BRAND_STATUS.DISABLED]);

export const BRAND_NAME_MAX = TEXT_LIMITS.brandName;

const brandNameSchema = requiredTextField('品牌名称', BRAND_NAME_MAX);

// ---------------- DTO（读） ----------------

export const BrandDtoSchema = z.object({
  id: idField(),
  name: z.string(),
  status: brandStatusSchema,
  remark: z.string().nullable(),
  createdAt: z.string(),
  version: versionField(),
});

export type BrandDto = z.infer<typeof BrandDtoSchema>;

const BrandOptionSchema = BrandDtoSchema.pick({
  id: true,
  name: true,
  status: true,
}).extend({
  searchText: z.string(),
});

export const BrandListRowSchema = BrandDtoSchema;

export type BrandListRow = z.infer<typeof BrandListRowSchema>;

// ---------------- 查询 ----------------

export const BrandListQuerySchema = PageQuerySchema.extend({
  keyword: searchKeyword(),
  status: brandStatusSchema.optional(),
});

export type BrandListQuery = z.infer<typeof BrandListQuerySchema>;

// ---------------- 批量 ----------------

export const BrandBatchIdsSchema = z.strictObject({
  ids: idListField({ max: 200, emptyMessage: '请先勾选品牌', maxMessage: '单次最多 200 个品牌' }),
});

export type BrandBatchIdsDto = z.infer<typeof BrandBatchIdsSchema>;

export const BrandBatchStatusSchema = BrandBatchIdsSchema.extend({
  status: brandStatusSchema,
});

export type BrandBatchStatusDto = z.infer<typeof BrandBatchStatusSchema>;

// ---------------- 保存 ----------------

export const BrandSaveSchema = z.strictObject({
  name: brandNameSchema,
  remark: nullableTextAreaField('备注', TEXT_LIMITS.remark).optional(),
});

export type BrandSaveDto = z.infer<typeof BrandSaveSchema>;

const BrandUpdateBodySchema = BrandSaveSchema.partial().extend({
  id: idField(),
  status: brandStatusSchema.optional(),
  version: versionField(),
});

export const BRAND_UPDATE_FIELDS = fieldList(BrandUpdateBodySchema, 'id', 'version');

export const BrandUpdateSchema = BrandUpdateBodySchema.refine(
  (v) => BRAND_UPDATE_FIELDS.some((k) => v[k] !== undefined),
  {
    message: '至少要提交一个要改动的字段',
    path: ['name'],
  },
);

export type BrandUpdateDto = z.infer<typeof BrandUpdateSchema>;

// ---------------- 命令体（详情/删除） ----------------

export const BrandIdSchema = z.object({
  id: idField(),
});

export type BrandIdDto = z.infer<typeof BrandIdSchema>;

export const BrandDeleteSchema = z.strictObject({
  id: idField(),
  version: versionField(),
});
export type BrandDeleteDto = z.infer<typeof BrandDeleteSchema>;

// ---------------- 端点 ----------------

export const brandContracts = {
  brandList: defineEndpoint('POST', '/product/brand/list', {
    body: BrandListQuerySchema,
    response: PageResultSchema(BrandListRowSchema),
  }),
  brandOptions: defineEndpoint('POST', '/product/brand/options', {
    response: z.object({
      list: z.array(BrandOptionSchema),
    }),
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
    body: BrandDeleteSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  brandBatchDelete: defineEndpoint('POST', '/product/brand/batch-delete', {
    body: BrandBatchIdsSchema,
    response: BatchDeleteResultSchema,
  }),
  brandBatchStatus: defineEndpoint('POST', '/product/brand/batch-status', {
    body: BrandBatchStatusSchema,
    response: BatchStatusResultSchema,
  }),
  brandDetail: defineEndpoint('POST', '/product/brand/detail', {
    body: BrandIdSchema,
    response: BrandDtoSchema,
  }),
};
