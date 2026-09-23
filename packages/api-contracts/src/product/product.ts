import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../endpoint.js';
import { costDtoSchema, moneyDtoSchema, moneySchema } from '../money.js';
import type { PriceAdjustMode, PriceRounding } from '../money.js';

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

// ---------------- 批量改价（2026-09-23 二次重构：范围 → 规则 → 预览 → 执行） ----------------
// 向导式任务流：圈范围（勾选 ids 或当前筛选 filter）→ 定规则（售价/进货价各一条，可为空）
// → 预览（服务端同源计算，可逐行微调）→ 单事务原子执行。规则进协议由服务端计算落库，
// 预览与执行共用同一套计算（money-core adjustPrice），"预览即结果"；
// 售价/进货价一次提交原子生效，进货价目标另需 product.cost（service 层字段级校验，铁律 12）。

/** 调整方式中文名（跨端展示唯一来源） */
export const PRICE_ADJUST_MODE_NAMES: Record<PriceAdjustMode, string> = {
  set: '设为固定值',
  offset: '加减金额',
  percent: '按百分比',
};

/** 取整策略中文名（零售抹零口径，计算在 money-core adjustPrice） */
export const PRICE_ROUNDING_NAMES: Record<PriceRounding, string> = {
  none: '不取整',
  jiao: '抹角至 0.1',
  yuan: '抹元',
};

/** 疑似异常阈值：任一目标新价 ≥ 现价 × 该倍数即计入 riskyRows（执行前须人工确认） */
export const PRICE_RISK_MULTIPLIER = 10;

/** 筛选范围单次上限（服务端兜底校验；前端 Step1 按列表 total 预判禁用） */
export const BATCH_PRICE_FILTER_MAX = 5000;

export const ProductPriceRuleSchema = z.object({
  mode: z.enum(['set', 'offset', 'percent']),
  /** set 无符号语义（value 即绝对价），计算层忽略 */
  sign: z.enum(['+', '-']),
  value: moneySchema('请输入调整数值').refine((v) => Number(v) > 0, '调整数值必须大于 0'),
  rounding: z.enum(['none', 'jiao', 'yuan']).default('none'),
});

export type ProductPriceRuleDto = z.infer<typeof ProductPriceRuleSchema>;

/** 筛选范围 = 列表查询条件去掉分页（与 /product/list 同源：列表筛出什么，范围就是什么） */
export const ProductBatchPriceFilterSchema = ProductListQuerySchema.omit({
  page: true,
  pageSize: true,
});

export type ProductBatchPriceFilterDto = z.infer<typeof ProductBatchPriceFilterSchema>;

/** 改价范围二选一：勾选行 / 当前筛选结果 */
export const ProductBatchPriceScopeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ids'),
    ids: z.array(z.number().int()).min(1, '请先勾选商品').max(200, '勾选范围单次最多 200 个商品'),
  }),
  z.object({ kind: z.literal('filter'), filter: ProductBatchPriceFilterSchema }),
]);

export type ProductBatchPriceScopeDto = z.infer<typeof ProductBatchPriceScopeSchema>;

/** 逐行覆盖（预览阶段手填/微调的行）：绝对新价优先于规则 */
export const ProductBatchPriceOverrideItemSchema = z
  .object({
    id: z.number().int(),
    salePrice: moneySchema('新售价必须大于 0')
      .refine((v) => Number(v) > 0, '价格必须大于 0')
      .optional(),
    purchasePrice: moneySchema('新进货价必须大于 0')
      .refine((v) => Number(v) > 0, '价格必须大于 0')
      .optional(),
  })
  .refine((v) => v.salePrice != null || v.purchasePrice != null, '覆盖行至少填写一个新价');

export type ProductBatchPriceOverrideItemDto = z.infer<typeof ProductBatchPriceOverrideItemSchema>;

// 基础对象不带 refine（zod v4 禁 omit/extend），"至少一个改价意图"校验在最终 schema 上追加
const ProductBatchPricePlanBaseSchema = z.object({
  scope: ProductBatchPriceScopeSchema,
  /** null = 不动售价 */
  saleRule: ProductPriceRuleSchema.nullable().default(null),
  /** null = 不改进货价 */
  purchaseRule: ProductPriceRuleSchema.nullable().default(null),
  overrides: z.array(ProductBatchPriceOverrideItemSchema).max(500, '逐行手填最多 500 行').default([]),
});

/** 改价计划（execute 请求体）：规则 + 逐行覆盖的最终意图，服务端据此计算并原子落库 */
export const ProductBatchPricePlanSchema = ProductBatchPricePlanBaseSchema.refine(
  (v) => v.saleRule != null || v.purchaseRule != null || v.overrides.length > 0,
  { message: '请至少配置一条规则，或逐行填写新价', path: ['saleRule'] },
);

export type ProductBatchPricePlanDto = z.infer<typeof ProductBatchPricePlanSchema>;

/** 预览请求 = 计划 + 明细分页/搜索/只看有变动（服务端全范围算汇总，明细按此过滤分页） */
export const ProductBatchPricePreviewSchema = ProductBatchPricePlanBaseSchema.extend({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
  keyword: z.string().optional(),
  changedOnly: z.boolean().default(false),
});

export type ProductBatchPricePreviewDto = z.infer<typeof ProductBatchPricePreviewSchema>;

/** 预览明细行：from/to 均为 canonical 两位文本；to 为 null = 该字段无目标或无法计算 */
export const ProductBatchPriceRowSchema = z.object({
  id: z.number().int(),
  code: z.string(),
  name: z.string(),
  saleFrom: moneyDtoSchema().nullable(),
  saleTo: moneyDtoSchema().nullable(),
  purchaseFrom: moneyDtoSchema().nullable(),
  purchaseTo: moneyDtoSchema().nullable(),
  /** 该字段无法计算的原因（进货价未设置 × 加减/百分比）；空串 = 无 */
  saleSkipReason: z.string(),
  purchaseSkipReason: z.string(),
});

export type ProductBatchPriceRowDto = z.infer<typeof ProductBatchPriceRowSchema>;

/** 字段级汇总；整体为 null = 无该目标（规则与覆盖均未涉及） */
const PriceTargetSummarySchema = z.object({
  up: z.number().int(),
  down: z.number().int(),
  skipped: z.number().int(),
});

export const ProductBatchPriceSummarySchema = z.object({
  /** 范围命中商品数（含跳过行） */
  total: z.number().int(),
  /** 至少一个字段有变动的行数（执行按钮口径） */
  changedRows: z.number().int(),
  /** 疑似异常行数（新价 ≥ 现价 × PRICE_RISK_MULTIPLIER），执行前须人工核对 */
  riskyRows: z.number().int(),
  sale: PriceTargetSummarySchema.nullable(),
  purchase: PriceTargetSummarySchema.nullable(),
});

export type ProductBatchPriceSummaryDto = z.infer<typeof ProductBatchPriceSummarySchema>;

export const ProductBatchPricePreviewResultSchema = z.object({
  summary: ProductBatchPriceSummarySchema,
  /** 规则计算非法的行（≤ 0 / 超列宽），非空时前端拦执行并提示改规则 */
  invalid: z.array(z.string()),
  list: z.array(ProductBatchPriceRowSchema),
  /** 当前过滤（keyword / changedOnly）下的分页总数 */
  total: z.number().int(),
});

export type ProductBatchPricePreviewResult = z.infer<typeof ProductBatchPricePreviewResultSchema>;

/** 执行结果：售价/进货价一个事务原子生效；updated = 任一字段有变的行数 */
export const ProductBatchPriceResultSchema = z.object({
  updated: z.number().int(),
  saleUpdated: z.number().int(),
  purchaseUpdated: z.number().int(),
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
  // 批量改价（向导两端点）：preview = 同源计算 + 分页明细/汇总；execute = 单事务原子落库。
  // 进货价目标的 product.cost 权限在 service 层字段级校验（铁律 12）
  productBatchPricePreview: defineEndpoint('POST', '/product/batch-price/preview', {
    body: ProductBatchPricePreviewSchema,
    response: ProductBatchPricePreviewResultSchema,
  }),
  productBatchPriceExecute: defineEndpoint('POST', '/product/batch-price/execute', {
    body: ProductBatchPricePlanSchema,
    response: ProductBatchPriceResultSchema,
  }),
};
