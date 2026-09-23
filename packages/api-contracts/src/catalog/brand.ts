import { z } from 'zod';
import { defineEndpoint } from '../endpoint.js';

// ---------------------------------------------------------------------------
// 品牌（REQUIREMENTS 5.5；表结构 server/prisma/schema/product.prisma）
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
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

// ---------------- DTO（读） ----------------

export const BrandDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
  status: z.enum(['enabled', 'disabled']),
  sortOrder: z.number().int(),
  remark: z.string().nullable(),
  createdAt: z.string(),
});

export type BrandDto = z.infer<typeof BrandDtoSchema>;

export const BrandIdSchema = z.object({ id: z.number().int() });
export type BrandIdDto = z.infer<typeof BrandIdSchema>;

// ---------------- 查询 ----------------

export const BrandListQuerySchema = z.object({
  keyword: z.string().optional(),
});

export type BrandListQuery = z.infer<typeof BrandListQuerySchema>;

// ---------------- 保存 ----------------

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

// ---------------- 品牌联想随手建（录商品表单） ----------------

export const BrandEnsureSchema = z.object({
  name: z.string().trim().min(1, '请输入品牌名称').max(50),
});

export type BrandEnsureDto = z.infer<typeof BrandEnsureSchema>;

export const BrandEnsureResultSchema = z.object({
  id: z.number(),
  name: z.string(),
  /** true = 本次新建（记日志"品牌随手建"） */
  created: z.boolean(),
});

export type BrandEnsureResult = z.infer<typeof BrandEnsureResultSchema>;

// ---------------- 端点 ----------------

export const brandContracts = {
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
  /** 品牌联想：按关键字查已有品牌（list 页用完整 brandList 亦可，此处供联想框）。
   *  返回全量（含停用，item 带 status）——停用品牌由前端灰显过滤，
   *  保证编辑"已挂停用品牌"的商品时选项不缺失、表单不被误清 */
  brandOptions: defineEndpoint('POST', '/product/brand/options', {
    body: z.object({ keyword: z.string().optional() }),
    response: z.object({
      list: z.array(
        z.object({ id: z.number(), name: z.string(), status: z.enum(['enabled', 'disabled']) }),
      ),
    }),
  }),
  brandEnsure: defineEndpoint('POST', '/product/brand/ensure', {
    body: BrandEnsureSchema,
    response: BrandEnsureResultSchema,
  }),
};
