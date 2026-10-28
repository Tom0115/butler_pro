import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../core/endpoint.js';
import { nameField, nullableTextAreaField, searchKeyword } from '../core/text-field.js';
import { idField, optionalVersionField, versionField } from '../core/number-field.js';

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

export const BRAND_STATUS_NAMES: Record<BrandStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// 状态 wire 枚举只此一份（零外部消费故不导出）：DTO 与保存入参引用同一实例
const brandStatusSchema = z.enum([BRAND_STATUS.ENABLED, BRAND_STATUS.DISABLED]);

// 品牌名输入规则只此一份：保存与联想随手建共用（名域工厂：剥不可见字符 + trim 防重档；
// 大小写变体的重档由服务层忽略大小写预检拦截）
const brandNameSchema = nameField('品牌', 50);

// ---------------- DTO（读） ----------------

export const BrandDtoSchema = z.object({
  id: idField(),
  name: z.string().min(1, '品牌名称不能为空').max(50, '品牌名称最长 50 个字符'),
  status: brandStatusSchema,
  remark: z.string().max(200, '备注最长 200 个字符').nullable(),
  createdAt: z.string(),
  // 乐观锁版本号（2026-10-28）：编辑时随请求回传，服务端 CAS 比对后自增，
  // 防两名用户并发改同一品牌造成"后写盖前写"（丢失更新）
  version: versionField(),
});

export type BrandDto = z.infer<typeof BrandDtoSchema>;

export const BrandIdSchema = z.object({
  id: idField(),
  // 乐观锁（P3）：带上时「看到即删」，版本不符拒 BRAND_VERSION_CONFLICT；
  // 不带则退化为无条件删除（幂等），兼容非 UI 调用方
  version: optionalVersionField(),
});
export type BrandIdDto = z.infer<typeof BrandIdSchema>;

// ---------------- 查询 ----------------

// 关键字过滤入参（brandOptions 用；不分页，全量返回本地筛选——品牌量级小）
export const BrandOptionsQuerySchema = z.object({
  keyword: searchKeyword(100),
});

export type BrandOptionsQuery = z.infer<typeof BrandOptionsQuerySchema>;

// 品牌列表：管理页分页（page/pageSize 默认 1/20、上限 100），关键字过滤口径同上
export const BrandListQuerySchema = BrandOptionsQuerySchema.extend(PageQuerySchema.shape);

export type BrandListQuery = z.infer<typeof BrandListQuerySchema>;

// ---------------- 保存 ----------------

// 新建入参：不含 status——新建恒为启用（停用/启用走编辑或行内开关），
// 契约上不接受 status，避免"传了停用却建成启用"的静默不一致（2026-10-28）。
export const BrandSaveSchema = z.object({
  name: brandNameSchema,
  // 差量语义（api.md）：undefined = 不改动，显式 null = 清空。此前是 z.string().max(200)
  // .optional()，收不了 null，客户端把"清空备注"发成 undefined 就变成"不改动"——
  // 备注一旦填过就再也删不掉。nullableTextAreaField 同时补上剥不可见字符与 trim，并保留换行
  remark: nullableTextAreaField('备注', 200).optional(),
});

export type BrandSaveDto = z.infer<typeof BrandSaveSchema>;

// 编辑入参：在新建基础上加 id 与 status（status 缺省 = 不改动）
// version 必填（乐观锁）：调用方须回传列表/详情拿到的当前版本，服务端 CAS 比对，
// 版本不一致即拒（PRODUCT_BRAND_VERSION_CONFLICT），避免并发丢失更新
export const BrandUpdateSchema = BrandSaveSchema.extend({
  id: idField(),
  status: brandStatusSchema.optional(),
  version: versionField(),
});

export type BrandUpdateDto = z.infer<typeof BrandUpdateSchema>;

// ---------------- 品牌联想随手建（录商品表单） ----------------

export const BrandEnsureSchema = z.object({ name: brandNameSchema });

export type BrandEnsureDto = z.infer<typeof BrandEnsureSchema>;

export const BrandEnsureResultSchema = z.object({
  id: idField(),
  name: z.string().min(1, '品牌名称不能为空').max(50, '品牌名称最长 50 个字符'),
  /** true = 本次新建（记日志"品牌随手建"） */
  created: z.boolean(),
});

export type BrandEnsureResult = z.infer<typeof BrandEnsureResultSchema>;

// ---------------- 端点 ----------------

export const brandContracts = {
  brandList: defineEndpoint('POST', '/product/brand/list', {
    body: BrandListQuerySchema,
    response: PageResultSchema(BrandDtoSchema),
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
    body: BrandOptionsQuerySchema,
    response: z.object({
      list: z.array(BrandDtoSchema.pick({ id: true, name: true, status: true })),
    }),
  }),
  brandEnsure: defineEndpoint('POST', '/product/brand/ensure', {
    body: BrandEnsureSchema,
    response: BrandEnsureResultSchema,
  }),
};
