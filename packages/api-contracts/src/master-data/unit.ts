import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { nameField, searchKeyword } from '../core/text-field.js';
import { idField } from '../core/number-field.js';

// ---------------------------------------------------------------------------
// 单位（REQUIREMENTS 5.5）：与品牌同构的启停口径；展示序 = id 序（sortOrder 已砍，2026-09-24）
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
// ---------------------------------------------------------------------------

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
  name: z.string().min(1, '单位名称不能为空').max(20, '单位名称最长 20 个字符'),
  status: unitStatusSchema,
  createdAt: z.string(),
});

export type UnitDto = z.infer<typeof UnitDtoSchema>;

export const UnitIdSchema = z.object({
  id: idField(),
});
export type UnitIdDto = z.infer<typeof UnitIdSchema>;

// ---------------- 查询 ----------------

export const UnitListQuerySchema = z.object({
  keyword: searchKeyword(100),
});

export type UnitListQuery = z.infer<typeof UnitListQuerySchema>;

// ---------------- 保存 ----------------

// trim 防前后空格重档；大小写变体（kg/KG）由服务层忽略大小写预检拦截
export const UnitSaveSchema = z.object({
  name: nameField('单位', 20),
  // 仅编辑有效（undefined = 不改动）；新建恒为启用
  status: unitStatusSchema.optional(),
});

export type UnitSaveDto = z.infer<typeof UnitSaveSchema>;

export const UnitUpdateSchema = UnitSaveSchema.extend({ id: idField() });

export type UnitUpdateDto = z.infer<typeof UnitUpdateSchema>;

// ---------------- 端点 ----------------

export const unitContracts = {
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
  // 录商品表单的单位下拉：返回全量（含停用，item 带 status），停用由前端灰显禁选（防表单误清）
  unitOptions: defineEndpoint('POST', '/product/unit/options', {
    response: z.object({
      list: z.array(UnitDtoSchema.pick({ id: true, name: true, status: true })),
    }),
  }),
};
