import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';
import { costDtoSchema, moneyDtoSchema, moneySchema } from './money.js';

// ---------------------------------------------------------------------------
// 商品管理契约（REQUIREMENTS 3.1 / 5.4）
// 搜索机制：search_text 多关键词 AND 全命中（5.4）；成本字段按角色过滤（铁律 12）
// ---------------------------------------------------------------------------

/** 商品状态（封闭小集合，DB 层 Prisma enum） */
export const PRODUCT_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type ProductStatus = (typeof PRODUCT_STATUS)[keyof typeof PRODUCT_STATUS];

/** 商品状态中文映射（前端展示用） */
export const PRODUCT_STATUS_NAMES: Record<ProductStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// ---------------- DTO ----------------

export const ProductDtoSchema = z.object({
  id: z.number(),
  code: z.string(),
  name: z.string(),
  aliases: z.array(z.string()), // 别名数组（DB 逗号分隔存储，接口层拆分）
  categoryId: z.number().nullable(),
  categoryName: z.string().nullable(),
  brandId: z.number().nullable(),
  brandName: z.string().nullable(),
  spec: z.string().nullable(),
  unitId: z.number(),
  unitName: z.string(),
  salePrice: moneyDtoSchema(),
  minStock: moneyDtoSchema().nullable(),
  maxStock: moneyDtoSchema().nullable(),
  status: z.enum(['enabled', 'disabled']),
  remark: z.string().nullable(),
  /** 档案进货价（采购参考价，人工维护）；product.cost 权限，无权限为 null */
  purchasePrice: moneyDtoSchema().nullable(),
  // 系统自动维护只读字段（5.4）
  avgCost: costDtoSchema().nullable(), // product.cost 权限
  lastCostPrice: costDtoSchema().nullable(), // product.cost 权限
  lastPurchaseDate: z.string().nullable(), // product.cost 权限（YYYY-MM-DD）
  defaultSupplierName: z.string().nullable(), // product.cost 权限
  // 库存与成本可见性
  qty: moneyDtoSchema().nullable(), // 实时库存（product.view 可见）
  canSeeCost: z.boolean(), // 服务端按角色下发，前端据此显隐成本列
  createdAt: z.string(),
  // 期初归档（编辑页只读展示；列表不返回）
  /** 期初库存：来源 = INIT 流水（库存真相在流水，不在商品表），仅详情端点返回 */
  initialQty: moneyDtoSchema().nullable().optional(),
  /** 期初成本：建档时归档的移动均价初值，建档后永不修改；product.cost 权限，无权限/未存档为 null */
  initialAvgCost: costDtoSchema().nullable(),
});

export type ProductDto = z.infer<typeof ProductDtoSchema>;

export const ProductListQuerySchema = PageQuerySchema.extend({
  /** 多关键词，空格分隔（'zt nxb 63'），服务端分词后 AND 全命中 */
  keywords: z.string().optional(),
  categoryId: z.number().int().optional(),
  /** 未分类（category_id 为空）；与 categoryId 互斥，同时给时以 uncategorized 优先 */
  uncategorized: z.boolean().optional(),
  brandId: z.number().int().optional(),
  /** 库存过滤：in = 有库存（qty > 0），zero = 零库存（无库存记录或 qty ≤ 0） */
  stock: z.enum(['in', 'zero']).optional(),
  status: z.enum(['enabled', 'disabled']).optional(),
});

export type ProductListQuery = z.infer<typeof ProductListQuerySchema>;

export const ProductNextCodeSchema = z.object({
  code: z.string(),
});

export type ProductNextCodeDto = z.infer<typeof ProductNextCodeSchema>;

// ---------------- 防重两级提示（3.1 建档防重） ----------------

export const ProductDuplicateCheckSchema = z.object({
  id: z.number().int().optional(), // 编辑时排除自身
  name: z.string().min(1),
  spec: z.string().optional().default(''),
  brandName: z.string().optional().default(''),
});

export type ProductDuplicateCheckDto = z.infer<typeof ProductDuplicateCheckSchema>;

export const ProductDuplicateCheckResultSchema = z.object({
  /** none 无疑似 / strong 名称+规格+品牌全同（强提示）/ weak 仅名称同（弱提示） */
  level: z.enum(['none', 'strong', 'weak']),
  /** 疑似商品（名称+编码+规格+品牌），供确认弹窗列示 */
  items: z.array(
    z.object({
      id: z.number(),
      code: z.string(),
      name: z.string(),
      spec: z.string().nullable(),
      brandName: z.string().nullable(),
    }),
  ),
});

export type ProductDuplicateCheckResult = z.infer<typeof ProductDuplicateCheckResultSchema>;

// ---------------- 保存 ----------------

// 基础对象不带 refine（zod v4 禁止对含 refinement 的 schema 做 omit/extend），
// min<=max 校验通过 minMaxRefine 在各最终 schema 上统一追加
const ProductSaveBaseSchema = z.object({
  /** 编码任意字符组合（自动生成为纯数字流水 1001 起）；唯一性由 DB unique + guardDb 兜底 */
  code: z.string().trim().min(1, '请输入商品编码').max(32, '商品编码最长 32 位'),
  name: z.string().min(1, '请输入商品名称').max(100),
  /** 别名数组；单项不允许逗号（DB 逗号分隔存储） */
  aliases: z
    .array(z.string().min(1).max(50).refine((s) => !s.includes(','), '别名不能包含逗号'))
    .max(20, '别名最多 20 个')
    .default([]),
  /** 未分类（null）：REQUIREMENTS 5.6 放开必选后允许无分类商品 */
  categoryId: z.number().int().nullable().optional(),
  brandId: z.number().int().nullable().default(null),
  spec: z.string().max(50).nullable().default(null),
  unitId: z.number().int({ message: '请选择单位' }),
  // 金额/数量字段统一 moneySchema 工厂（string 模式）：拒绝超过两位小数的输入 + 位宽护栏（money.md 钱相关设计）
  salePrice: moneySchema('请输入销售价'),
  /** 档案进货价；仅 product.cost 角色可写：undefined = 不改动（无权限端不传），null = 清空 */
  purchasePrice: moneySchema('进货价须为数字').nullable().optional(),
  minStock: moneySchema('库存下限须为数字').nullable().default(null),
  maxStock: moneySchema('库存上限须为数字').nullable().default(null),
  status: z.enum(['enabled', 'disabled']).default('enabled'),
  remark: z.string().max(500).nullable().default(null),
  /** 仅新建时有效：期初库存（生成"期初"流水）；编辑传了也忽略 */
  initialQty: moneySchema('期初库存须为数字').optional(),
  /** 仅新建时有效：期初成本（作为移动加权均价的初始值） */
  initialAvgCost: moneySchema('期初成本须为数字').optional(),
});

const minMaxRefine = (v: { minStock?: string | null; maxStock?: string | null }) =>
  v.minStock == null || v.maxStock == null || Number(v.minStock) <= Number(v.maxStock);

const MIN_MAX_MESSAGE = { message: '库存下限不能大于上限', path: ['maxStock'] };

export const ProductSaveSchema = ProductSaveBaseSchema.refine(minMaxRefine, MIN_MAX_MESSAGE);

export type ProductSaveDto = z.infer<typeof ProductSaveBaseSchema>;

export const ProductUpdateSchema = ProductSaveBaseSchema.omit({
  initialQty: true,
  initialAvgCost: true,
})
  .extend({ id: z.number().int() })
  .refine(minMaxRefine, MIN_MAX_MESSAGE);

export type ProductUpdateDto = z.infer<typeof ProductUpdateSchema>;

/** 新建确认（防重弹窗点"仍要保存"后带 confirmed=true 重发） */
export const ProductCreateSchema = ProductSaveBaseSchema
  .extend({ confirmed: z.boolean().default(false) })
  .refine(minMaxRefine, MIN_MAX_MESSAGE);

export type ProductCreateDto = z.infer<typeof ProductCreateSchema>;

export const ProductIdSchema = z.object({ id: z.number().int() });

export type ProductIdDto = z.infer<typeof ProductIdSchema>;

// ---------------- 品牌联想输入（录商品时顺手新建） ----------------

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

// ---------------- 批量操作（商品列表多选 → 移至分类 / 删除 / 启用停用） ----------------

/** 批量操作的选中 id 集合（三个批量端点共用同一上限） */
export const ProductBatchIdsSchema = z.object({
  ids: z.array(z.number().int()).min(1, '请先勾选商品').max(200, '单次最多 200 个商品'),
});

export type ProductBatchIdsDto = z.infer<typeof ProductBatchIdsSchema>;

export const ProductBatchCategorySchema = ProductBatchIdsSchema.extend({
  /** null = 移至未分类 */
  categoryId: z.number().int().nullable(),
});

export type ProductBatchCategoryDto = z.infer<typeof ProductBatchCategorySchema>;

export const ProductBatchStatusSchema = ProductBatchIdsSchema.extend({
  status: z.enum(['enabled', 'disabled']),
});

export type ProductBatchStatusDto = z.infer<typeof ProductBatchStatusSchema>;

/** 批量删除结果：有流水/库存的商品按删除保护规则（F2，与单个删除同口径）跳过并回报原因 */
export const ProductBatchDeleteResultSchema = z.object({
  deleted: z.number().int(),
  skipped: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export type ProductBatchDeleteResult = z.infer<typeof ProductBatchDeleteResultSchema>;

export const productContracts = {
  productList: defineEndpoint('POST', '/product/list', {
    body: ProductListQuerySchema,
    response: PageResultSchema(ProductDtoSchema),
  }),
  productNextCode: defineEndpoint('POST', '/product/next-code', {
    response: ProductNextCodeSchema,
  }),
  productDuplicateCheck: defineEndpoint('POST', '/product/duplicate-check', {
    body: ProductDuplicateCheckSchema,
    response: ProductDuplicateCheckResultSchema,
  }),
  productDetail: defineEndpoint('POST', '/product/detail', {
    body: ProductIdSchema,
    response: ProductDtoSchema,
  }),
  productCreate: defineEndpoint('POST', '/product/create', {
    body: ProductCreateSchema,
    response: ProductDtoSchema,
  }),
  productUpdate: defineEndpoint('POST', '/product/update', {
    body: ProductUpdateSchema,
    response: ProductDtoSchema,
  }),
  productDelete: defineEndpoint('POST', '/product/delete', {
    body: ProductIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  productBatchCategory: defineEndpoint('POST', '/product/batch-category', {
    body: ProductBatchCategorySchema,
    response: z.object({ updated: z.number() }),
  }),
  productBatchStatus: defineEndpoint('POST', '/product/batch-status', {
    body: ProductBatchStatusSchema,
    response: z.object({ updated: z.number() }),
  }),
  productBatchDelete: defineEndpoint('POST', '/product/batch-delete', {
    body: ProductBatchIdsSchema,
    response: ProductBatchDeleteResultSchema,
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
  unitOptions: defineEndpoint('POST', '/product/unit/options', {
    response: z.object({
      list: z.array(
        z.object({ id: z.number(), name: z.string(), status: z.enum(['enabled', 'disabled']) }),
      ),
    }),
  }),
};

// ---------------- Excel 批量导入（3.1，M2 附带） ----------------

/** 导入行：分类/单位/品牌按名称解析（模板为人工可读的名称而非 id） */
export const ProductImportRowSchema = z.object({
  /** 空 = 自动生成流水号；填了则不与已有重复（任意字符组合） */
  code: z.string().trim().max(32).optional().default(''),
  name: z.string().trim().min(1, '名称不能为空').max(100),
  /** 逗号或顿号分隔的别名串 */
  aliases: z.string().trim().max(500).optional().default(''),
  /** 分类路径："食品/饮料/可乐"，/ 分隔最多 5 级；空 = 未分类 */
  categoryPath: z.string().trim().max(120).optional().default(''),
  brandName: z.string().trim().max(50).optional().default(''),
  spec: z.string().trim().max(50).optional().default(''),
  unitName: z.string().trim().min(1, '单位不能为空').max(20),
  /** 期初成本（作为移动加权均价初值） */
  costPrice: moneySchema('成本价须为数字').optional(),
  /** 档案进货价（采购参考价） */
  purchasePrice: moneySchema('进货价须为数字').optional(),
  salePrice: moneySchema('销售价不能为空且须为数字'),
  initialQty: moneySchema('期初库存须为数字').optional(),
  minStock: moneySchema('库存下限须为数字').optional(),
  maxStock: moneySchema('库存上限须为数字').optional(),
});

export type ProductImportRowDto = z.infer<typeof ProductImportRowSchema>;

export const ProductImportSchema = z.object({
  rows: z.array(ProductImportRowSchema).min(1, '没有可导入的数据').max(1000),
});

export type ProductImportDto = z.infer<typeof ProductImportSchema>;

export const ProductImportResultSchema = z.object({
  results: z.array(
    z.object({
      row: z.number(), // 1 起行号（对应模板数据行）
      name: z.string(),
      /** 成功为生成的编码，失败为 null */
      code: z.string().nullable(),
      success: z.boolean(),
      /** 失败原因（可直接展示） */
      message: z.string(),
    }),
  ),
  successCount: z.number(),
  failCount: z.number(),
});

export type ProductImportResult = z.infer<typeof ProductImportResultSchema>;

export const productImportContract = defineEndpoint('POST', '/product/import', {
  body: ProductImportSchema,
  response: ProductImportResultSchema,
});
