import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';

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

/** 库存流水业务类型（5.3 inventory_records.biz_type；随里程碑扩充） */
export const INVENTORY_BIZ_TYPES = {
  INIT: 'init', // 期初
  PURCHASE_IN: 'purchase_in', // 采购入库
  PURCHASE_RETURN: 'purchase_return', // 采购退货
  SALE_OUT: 'sale_out', // 销售出库
  SALE_RETURN: 'sale_return', // 销售退回
  EXCHANGE: 'exchange', // 换货
  STOCKTAKE: 'stocktake', // 盘点
  ADJUST: 'adjust', // 报损报溢
  REVERSE: 'reverse', // 冲正
} as const;

export type InventoryBizType =
  (typeof INVENTORY_BIZ_TYPES)[keyof typeof INVENTORY_BIZ_TYPES];

/** 库存流水类型中文名 */
export const INVENTORY_BIZ_TYPE_NAMES: Record<InventoryBizType, string> = {
  init: '期初',
  purchase_in: '采购入库',
  purchase_return: '采购退货',
  sale_out: '销售出库',
  sale_return: '销售退回',
  exchange: '换货',
  stocktake: '盘点',
  adjust: '调整',
  reverse: '冲正',
};

// ---------------- DTO ----------------

export const ProductDtoSchema = z.object({
  id: z.number(),
  code: z.string(),
  name: z.string(),
  aliases: z.array(z.string()), // 别名数组（DB 逗号分隔存储，接口层拆分）
  categoryId: z.number(),
  categoryName: z.string(),
  brandId: z.number().nullable(),
  brandName: z.string().nullable(),
  spec: z.string().nullable(),
  unitId: z.number(),
  unitName: z.string(),
  salePrice: z.number(),
  minSalePrice: z.number().nullable(),
  minStock: z.number().nullable(),
  maxStock: z.number().nullable(),
  status: z.enum(['enabled', 'disabled']),
  remark: z.string().nullable(),
  // 系统自动维护只读字段（5.4）
  avgCost: z.number().nullable(), // product.cost 权限
  lastCostPrice: z.number().nullable(), // product.cost 权限
  lastPurchaseDate: z.string().nullable(), // product.cost 权限（YYYY-MM-DD）
  defaultSupplierName: z.string().nullable(), // product.cost 权限
  // 库存与成本可见性
  qty: z.number().nullable(), // 实时库存（product.view 可见）
  canSeeCost: z.boolean(), // 服务端按角色下发，前端据此显隐成本列
  createdAt: z.string(),
});

export type ProductDto = z.infer<typeof ProductDtoSchema>;

export const ProductListQuerySchema = PageQuerySchema.extend({
  /** 多关键词，空格分隔（'zt nxb 63'），服务端分词后 AND 全命中 */
  keywords: z.string().optional(),
  categoryId: z.number().int().optional(),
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
  code: z
    .string()
    .min(1, '请输入商品编码')
    .max(32)
    .regex(/^\d+$/, '商品编码须为纯数字'),
  name: z.string().min(1, '请输入商品名称').max(100),
  /** 别名数组；单项不允许逗号（DB 逗号分隔存储） */
  aliases: z
    .array(z.string().min(1).max(50).refine((s) => !s.includes(','), '别名不能包含逗号'))
    .max(20, '别名最多 20 个')
    .default([]),
  categoryId: z.number().int({ message: '请选择分类' }),
  brandId: z.number().int().nullable().default(null),
  spec: z.string().max(50).nullable().default(null),
  unitId: z.number().int({ message: '请选择单位' }),
  // 金额/数量字段统一 multipleOf(0.01)：拒绝超过两位小数的输入（9.10 钱相关设计）
  salePrice: z.number({ message: '请输入销售价' }).min(0, '销售价不能为负').multipleOf(0.01, '最多两位小数'),
  minSalePrice: z.number().min(0).multipleOf(0.01, '最多两位小数').nullable().default(null),
  minStock: z.number().min(0).multipleOf(0.01, '最多两位小数').nullable().default(null),
  maxStock: z.number().min(0).multipleOf(0.01, '最多两位小数').nullable().default(null),
  status: z.enum(['enabled', 'disabled']).default('enabled'),
  remark: z.string().max(500).nullable().default(null),
  /** 仅新建时有效：期初库存（生成"期初"流水）；编辑传了也忽略 */
  initialQty: z.number().min(0, '期初库存不能为负').multipleOf(0.01, '最多两位小数').optional(),
  /** 仅新建时有效：期初成本（作为移动加权均价的初始值） */
  initialAvgCost: z.number().min(0).multipleOf(0.01, '最多两位小数').optional(),
});

const minMaxRefine = (v: { minStock?: number | null; maxStock?: number | null }) =>
  v.minStock == null || v.maxStock == null || v.minStock <= v.maxStock;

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
  name: z.string().min(1, '请输入品牌名称').max(50),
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
  /** 品牌联想：按关键字查已有品牌（list 页用完整 brandList 亦可，此处供联想框） */
  brandOptions: defineEndpoint('POST', '/product/brand/options', {
    body: z.object({ keyword: z.string().optional() }),
    response: z.object({ list: z.array(z.object({ id: z.number(), name: z.string() })) }),
  }),
  brandEnsure: defineEndpoint('POST', '/product/brand/ensure', {
    body: BrandEnsureSchema,
    response: BrandEnsureResultSchema,
  }),
  unitOptions: defineEndpoint('POST', '/product/unit/options', {
    response: z.object({ list: z.array(z.object({ id: z.number(), name: z.string() })) }),
  }),
};

// ---------------- Excel 批量导入（3.1，M2 附带） ----------------

/** 导入行：分类/单位/品牌按名称解析（模板为人工可读的名称而非 id） */
export const ProductImportRowSchema = z.object({
  /** 空 = 自动生成流水号；填了则须为纯数字且不与已有重复 */
  code: z.string().trim().max(32).optional().default(''),
  name: z.string().trim().min(1, '名称不能为空').max(100),
  /** 逗号或顿号分隔的别名串 */
  aliases: z.string().trim().max(500).optional().default(''),
  /** "大类"或"大类/小类" */
  categoryPath: z.string().trim().min(1, '分类不能为空').max(120),
  brandName: z.string().trim().max(50).optional().default(''),
  spec: z.string().trim().max(50).optional().default(''),
  unitName: z.string().trim().min(1, '单位不能为空').max(20),
  /** 期初成本（作为移动加权均价初值） */
  costPrice: z.number({ message: '成本价须为数字' }).min(0, '成本价不能为负').multipleOf(0.01, '最多两位小数').optional(),
  salePrice: z.number({ message: '销售价不能为空且须为数字' }).min(0, '销售价不能为负').multipleOf(0.01, '最多两位小数'),
  initialQty: z.number({ message: '期初库存须为数字' }).min(0, '期初库存不能为负').multipleOf(0.01, '最多两位小数').optional(),
  minStock: z.number({ message: '库存下限须为数字' }).min(0, '库存下限不能为负').multipleOf(0.01, '最多两位小数').optional(),
  maxStock: z.number({ message: '库存上限须为数字' }).min(0, '库存上限不能为负').multipleOf(0.01, '最多两位小数').optional(),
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
