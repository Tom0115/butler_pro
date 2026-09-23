import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../endpoint.js';
import { costDtoSchema, moneyDtoSchema, moneySchema } from '../money.js';

// ---------------------------------------------------------------------------
// 商品管理契约（REQUIREMENTS 3.1 / 5.4）
// 搜索机制：search_text 多关键词 AND 全命中（5.4）；成本字段按角色过滤（铁律 12）
// 品牌联想/随手建与单位下拉的契约在 catalog/ 域（brand.ts / unit.ts）
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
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

// ---------------- DTO（读） ----------------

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

export const ProductIdSchema = z.object({ id: z.number().int() });

export type ProductIdDto = z.infer<typeof ProductIdSchema>;

export const ProductNextCodeSchema = z.object({
  code: z.string(),
});

export type ProductNextCodeDto = z.infer<typeof ProductNextCodeSchema>;

// ---------------- 查询 ----------------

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

// ---------------- 批量改价（2026-09-23，REQUIREMENTS 3.1） ----------------
// 三模式：set = 统一设价 / offset = 加减金额 / percent = 百分比；value 均为正数文本 + sign 定方向。
// 双端点分权：售价 = product.manage；进货价另需 product.cost（成本域写侧，铁律 12）。
// 结果边界（> 0 且 ≤ 列宽）由服务端计算后整批校验拒绝；进货价未设置的项在 offset/percent 下跳过。

const batchPricePercentSchema = z
  .string({ error: '百分比必须为字符串文本' })
  .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v), '百分比为最多两位小数的正数（如 "5" 表示 5%）');

const batchPriceIds = { ids: ProductBatchIdsSchema.shape.ids };

export const ProductBatchPriceSchema = z
  .discriminatedUnion('mode', [
    z.object({ ...batchPriceIds, mode: z.literal('set'), price: moneySchema('请输入统一价格') }),
    z.object({
      ...batchPriceIds,
      mode: z.literal('offset'),
      sign: z.enum(['+', '-']),
      delta: moneySchema('请输入调整金额'),
    }),
    z.object({
      ...batchPriceIds,
      mode: z.literal('percent'),
      sign: z.enum(['+', '-']),
      percent: batchPricePercentSchema,
    }),
  ])
  .superRefine((v, ctx) => {
    if (v.mode === 'set' && Number(v.price) <= 0) {
      ctx.addIssue({ code: 'custom', path: ['price'], message: '价格必须大于 0' });
    } else if (v.mode === 'offset' && Number(v.delta) <= 0) {
      ctx.addIssue({ code: 'custom', path: ['delta'], message: '调整金额必须大于 0' });
    } else if (v.mode === 'percent') {
      if (Number(v.percent) <= 0) {
        ctx.addIssue({ code: 'custom', path: ['percent'], message: '百分比必须大于 0' });
      } else if (v.sign === '-' && Number(v.percent) >= 100) {
        ctx.addIssue({ code: 'custom', path: ['percent'], message: '下调百分比不能达到 100（价格将归零）' });
      }
    }
  });

export type ProductBatchPriceDto = z.infer<typeof ProductBatchPriceSchema>;

/** 批量改价结果：与批量删除同款跳过回报（不存在 / 进货价未设置） */
export const ProductBatchPriceResultSchema = z.object({
  updated: z.number().int(),
  skipped: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export type ProductBatchPriceResult = z.infer<typeof ProductBatchPriceResultSchema>;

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
  productBatchPriceSale: defineEndpoint('POST', '/product/batch-price/sale', {
    body: ProductBatchPriceSchema,
    response: ProductBatchPriceResultSchema,
  }),
  productBatchPricePurchase: defineEndpoint('POST', '/product/batch-price/purchase', {
    body: ProductBatchPriceSchema,
    response: ProductBatchPriceResultSchema,
  }),
};
