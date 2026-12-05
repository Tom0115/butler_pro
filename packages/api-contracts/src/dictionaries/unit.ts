import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { requiredTextField, searchKeyword } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import { idField, idListField, versionField } from '../core/number-field.js';
import { BatchDeleteResultSchema, BatchStatusResultSchema } from '../core/batch-result.js';
import { fieldList } from '../core/field-list.js';

// ---------------- 常量 ----------------

export const UNIT_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type UnitStatus = (typeof UNIT_STATUS)[keyof typeof UNIT_STATUS];

export const UNIT_STATUS_NAMES: Record<UnitStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

const unitStatusSchema = z.enum([UNIT_STATUS.ENABLED, UNIT_STATUS.DISABLED]);

export const UNIT_NAME_MAX = TEXT_LIMITS.unitName;

const unitNameSchema = requiredTextField('单位名称', UNIT_NAME_MAX);

// ---------------- DTO（读） ----------------

export const UnitDtoSchema = z.object({
  id: idField(),
  name: z.string(),
  status: unitStatusSchema,
  createdAt: z.string(),
  version: versionField(),
});

export type UnitDto = z.infer<typeof UnitDtoSchema>;

const UnitOptionSchema = UnitDtoSchema.pick({
  id: true,
  name: true,
  status: true,
});

export const UnitListRowSchema = UnitDtoSchema;

export type UnitListRow = z.infer<typeof UnitListRowSchema>;

// ---------------- 查询 ----------------

export const UnitListQuerySchema = PageQuerySchema.extend({
  keyword: searchKeyword(),
  status: unitStatusSchema.optional(),
});

export type UnitListQuery = z.infer<typeof UnitListQuerySchema>;

// ---------------- 批量 ----------------

export const UnitBatchIdsSchema = z.strictObject({
  ids: idListField({ max: 200, emptyMessage: '请先勾选单位', maxMessage: '单次最多 200 个单位' }),
});

export type UnitBatchIdsDto = z.infer<typeof UnitBatchIdsSchema>;

export const UnitBatchStatusSchema = UnitBatchIdsSchema.extend({
  status: unitStatusSchema,
});

export type UnitBatchStatusDto = z.infer<typeof UnitBatchStatusSchema>;

// ---------------- 保存 ----------------

export const UnitSaveSchema = z.strictObject({
  name: unitNameSchema,
});

export type UnitSaveDto = z.infer<typeof UnitSaveSchema>;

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

// ---------------- 命令体（详情/删除） ----------------

export const UnitIdSchema = z.object({
  id: idField(),
});

export type UnitIdDto = z.infer<typeof UnitIdSchema>;

export const UnitDeleteSchema = z.strictObject({
  id: idField(),
  version: versionField(),
});
export type UnitDeleteDto = z.infer<typeof UnitDeleteSchema>;

// ---------------- 端点 ----------------

export const unitContracts = {
  unitList: defineEndpoint('POST', '/product/unit/list', {
    body: UnitListQuerySchema,
    response: PageResultSchema(UnitListRowSchema),
  }),
  unitOptions: defineEndpoint('POST', '/product/unit/options', {
    response: z.object({
      list: z.array(UnitOptionSchema),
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
  unitBatchDelete: defineEndpoint('POST', '/product/unit/batch-delete', {
    body: UnitBatchIdsSchema,
    response: BatchDeleteResultSchema,
  }),
  unitBatchStatus: defineEndpoint('POST', '/product/unit/batch-status', {
    body: UnitBatchStatusSchema,
    response: BatchStatusResultSchema,
  }),
  unitDetail: defineEndpoint('POST', '/product/unit/detail', {
    body: UnitIdSchema,
    response: UnitDtoSchema,
  }),
};
