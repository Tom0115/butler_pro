import { z } from 'zod';
import { dateString, defineEndpoint, PageQuerySchema, PageResultSchema, refineDateWindow } from './core/endpoint.js';
import { productStatusSchema } from './product/product.js';
import { moneyDtoSchema, quantityDtoSchema, quantitySchema } from './core/money.js';
import { nullableTextField, searchKeyword } from './core/text-field.js';
import { STOCKTAKE_SAVE_MAX } from './core/constants.js';

// ---------------------------------------------------------------------------
// 库存模块契约（REQUIREMENTS 3.3 / 5.3 / A1/A2）：
// 盘点（A2）：生成时快照账面数；录入实盘；确认时重读最新账面重算差异并调库存
// （stocktake 流水，走 B1）。盘点只记数量差异，不记盈亏金额。
// 预警：低于下限标红 / 高于上限标黄。出入库流水只读（A1 可追溯）。
// ---------------------------------------------------------------------------

/** 库存流水业务类型（5.3 inventory_records.biz_type）：init 期初 / purchase_in 采购入库 /
 *  sale_out 销售出库 / sale_return 销售退回 / stocktake 盘点 / adjust 调整 / reverse 冲正；
 *  无 purchase_return / exchange——换货 = 退货单(sale_return) + 新销售单(sale_out)
 *
 *  **冲正必须带来源（2026-10-22 审计）**：旧实现所有冲正都用裸 `reverse`，而 `biz_id` 是
 *  多态引用（无 FK）——同一 id 可能既是销售单又是进货单/退货单，流水页按销售单反查就会
 *  串单号/客户（实测：进货冲正显示成无关的 XS 单号）。现在按来源拆成三个叶子值，
 *  让 biz_id 的归属单值化；`reverse` 保留为历史存量 + 未分类兜底（前端只显示「冲正」）。 */
export const INVENTORY_BIZ_TYPES = {
  INIT: 'init', // 期初
  PURCHASE_IN: 'purchase_in', // 采购入库（2026-10-13 采购域最小回归）
  SALE_OUT: 'sale_out', // 销售出库
  SALE_RETURN: 'sale_return', // 销售退回
  STOCKTAKE: 'stocktake', // 盘点
  ADJUST: 'adjust', // 调整（报损报溢/手动入库）
  REVERSE_SALE: 'reverse_sale', // 冲正·销售单（改单冲正重出 / 作废回滚）
  REVERSE_PURCHASE: 'reverse_purchase', // 冲正·进货单
  REVERSE_RETURN: 'reverse_return', // 冲正·退货单
  /** 历史存量 + 未分类兜底：不允许新写入（新代码一律用上面三个带来源的叶子值） */
  REVERSE: 'reverse', // 冲正（历史）
} as const;

export type InventoryBizType =
  (typeof INVENTORY_BIZ_TYPES)[keyof typeof INVENTORY_BIZ_TYPES];

/** 库存流水类型中文名 */
export const INVENTORY_BIZ_TYPE_NAMES: Record<InventoryBizType, string> = {
  init: '期初',
  purchase_in: '采购入库',
  sale_out: '销售出库',
  sale_return: '销售退回',
  stocktake: '盘点',
  adjust: '调整',
  reverse_sale: '冲正·销售',
  reverse_purchase: '冲正·进货',
  reverse_return: '冲正·退货',
  reverse: '冲正',
};

/** 冲正类型集合：凡属之则「不影响净增」的业务（报表/统计按此判定） */
export const REVERSE_BIZ_TYPES: readonly InventoryBizType[] = [
  INVENTORY_BIZ_TYPES.REVERSE_SALE,
  INVENTORY_BIZ_TYPES.REVERSE_PURCHASE,
  INVENTORY_BIZ_TYPES.REVERSE_RETURN,
  INVENTORY_BIZ_TYPES.REVERSE,
];

export const STOCKTAKE_STATUS = {
  DRAFT: 'draft',
  CONFIRMED: 'confirmed',
  CANCELLED: 'cancelled',
} as const;

export type StocktakeStatus = (typeof STOCKTAKE_STATUS)[keyof typeof STOCKTAKE_STATUS];

export const STOCKTAKE_STATUS_NAMES: Record<StocktakeStatus, string> = {
  draft: '录入中',
  confirmed: '已确认',
  cancelled: '已作废',
};

export const StocktakeItemDtoSchema = z.object({
  id: z.number(),
  productId: z.number(),
  productName: z.string(),
  productCode: z.string(),
  spec: z.string().nullable(), // 规格走商品档案关联（静态属性不快照），详情/打印页辨认商品用
  unitName: z.string().nullable(),
  /** 账面数：数量语义且**可为负**（C2 负库存是合法台账状态——负库存商品生成盘点单时
   *  快照即为负）。坑 64：此处曾误用非负 moneyDtoSchema，详情页 zod parse 直接失败。 */
  bookQty: quantityDtoSchema(),
  /** 实盘数：录入侧强制 ≥ 0（StocktakeSaveActualSchema refine），输出保持非负 */
  actualQty: moneyDtoSchema().nullable(),
  diffQty: quantityDtoSchema().nullable(), // 负 = 盘亏
});

export type StocktakeItemDto = z.infer<typeof StocktakeItemDtoSchema>;

export const StocktakeDtoSchema = z.object({
  id: z.number(),
  stocktakeNo: z.string(),
  status: z.enum(['draft', 'confirmed', 'cancelled']),
  remark: z.string().nullable(),
  operatorName: z.string(),
  confirmedByName: z.string().nullable().optional(), // 仅详情返回
  confirmedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  canSave: z.boolean(),
  canConfirm: z.boolean(),
  canCancel: z.boolean(),
  /** 列表专用：盘点商品行数（详情走 items 数组） */
  itemCount: z.number().int().optional(),
  items: z.array(StocktakeItemDtoSchema).optional(), // 仅详情返回（已知坑⑩：共用 DTO 的重字段 optional 化）
});

export type StocktakeDto = z.infer<typeof StocktakeDtoSchema>;

/** 生成盘点单：scope=all 全部启用商品 / categoryId 某分类（连带子分类） */
export const StocktakeCreateSchema = z.object({
  scope: z.enum(['all', 'category']),
  categoryId: z.number().int().optional(),
  remark: nullableTextField('备注', 500).default(null),
});
export type StocktakeCreateDto = z.infer<typeof StocktakeCreateSchema>;

export const StocktakeSaveActualSchema = z.object({
  id: z.number().int(),
  items: z
    .array(
      z.object({
        itemId: z.number().int(),
        actualQty: quantitySchema('实盘数必须是数字').refine((v) => Number(v) >= 0, '实盘数不能为负'),
      }),
    )
    .min(1, '没有可保存的实盘数据')
    .max(STOCKTAKE_SAVE_MAX, `一次最多保存 ${STOCKTAKE_SAVE_MAX} 行实盘，请分批保存`),
});
export type StocktakeSaveActualDto = z.infer<typeof StocktakeSaveActualSchema>;

export const StocktakeConfirmSchema = z.object({ id: z.number().int() });
export type StocktakeConfirmDto = z.infer<typeof StocktakeConfirmSchema>;

export const StocktakeCancelSchema = z.object({ id: z.number().int() });
export type StocktakeCancelDto = z.infer<typeof StocktakeCancelSchema>;

/** 盘点单 id 体（详情查询用，与确认/作废同形） */
export const StocktakeIdSchema = z.object({ id: z.number().int() });
export type StocktakeIdDto = z.infer<typeof StocktakeIdSchema>;

/** 盘点单列表查询（2026-10-12 轻筛选定稿）：创建时间窗口 + 隐藏作废（视图开关——
 *  作废单是查错/审计才看的噪音，checkbox 替代状态下拉，对齐销售列表终版范式）。
 *  不做关键词搜索：月度低频单据年增数十张，翻页即全量（盘点单号是流水号无语义） */
export const StocktakeListQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    /** 创建时间窗口（YYYY-MM-DD 闭区间；空 = 不限） */
    dateFrom: dateString.optional(),
    dateTo: dateString.optional(),
    /** 隐藏已作废盘点单 */
    hideCancelled: z.boolean().optional(),
  }),
  'dateFrom',
  'dateTo',
);
export type StocktakeListQuery = z.infer<typeof StocktakeListQuerySchema>;

export const stocktakeContracts = {
  stocktakeList: defineEndpoint('POST', '/inventory/stocktake/list', {
    body: StocktakeListQuerySchema,
    response: PageResultSchema(StocktakeDtoSchema.omit({ items: true })),
  }),
  stocktakeDetail: defineEndpoint('POST', '/inventory/stocktake/detail', {
    body: StocktakeIdSchema,
    response: StocktakeDtoSchema,
  }),
  stocktakeCreate: defineEndpoint('POST', '/inventory/stocktake/create', {
    body: StocktakeCreateSchema,
    // id 供前端建单直达详情整页（2026-10-12 动线定稿：确认生成即跳 /inventory/stocktake/:id）
    response: z.object({ id: z.number().int(), stocktakeNo: z.string() }),
  }),
  /** 录入/保存实盘数（draft 状态，可多次保存） */
  stocktakeSaveActual: defineEndpoint('POST', '/inventory/stocktake/save-actual', {
    body: StocktakeSaveActualSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 确认：按最新账面重算差异 → 调库存（stocktake 流水） */
  stocktakeConfirm: defineEndpoint('POST', '/inventory/stocktake/confirm', {
    body: StocktakeConfirmSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  stocktakeCancel: defineEndpoint('POST', '/inventory/stocktake/cancel', {
    body: StocktakeCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};

// ---------------- 报损报溢（库存调整，3.3） ----------------

/** 报损报溢原因（3.3 封闭集合；额外说明走 remark，值即中文标签） */
export const INVENTORY_ADJUST_REASONS = {
  DAMAGE: '破损',
  EXPIRED: '过期',
  GIFT: '赠品',
  THEFT: '失窃',
  OTHER: '其他',
} as const;

export type InventoryAdjustReason =
  (typeof INVENTORY_ADJUST_REASONS)[keyof typeof INVENTORY_ADJUST_REASONS];

export const INVENTORY_ADJUST_REASON_OPTIONS = Object.values(INVENTORY_ADJUST_REASONS).map(
  (label) => ({ value: label, label }),
);

/** 报损报溢（库存调整）：管理员手工 ± 数量 + 原因 + 备注，adjust 流水留痕（B1 唯一入口）。
 *  changeQty 带符号：负 = 报损 / 正 = 报溢（允许负库存，见 C2——负数即待补录入库信号）；不设调整单表（5.3），
 *  原因与说明由服务端合并写入流水 remark。 */
export const InventoryAdjustCreateSchema = z.object({
  productId: z.number().int(),
  changeQty: quantitySchema('调整数量必须是数字').refine((v) => !/^-?0+(\.0+)?$/.test(v), '调整数量不能为 0'),
  reason: z.enum(
    Object.values(INVENTORY_ADJUST_REASONS) as [InventoryAdjustReason, ...InventoryAdjustReason[]],
  ),
  remark: nullableTextField('备注', 200).default(null),
});
export type InventoryAdjustCreateDto = z.infer<typeof InventoryAdjustCreateSchema>;

export const inventoryAdjustContracts = {
  adjustCreate: defineEndpoint('POST', '/inventory/adjust/create', {
    body: InventoryAdjustCreateSchema,
    response: z.object({ afterQty: quantityDtoSchema() }),
  }),
};

// ---------------- 实时库存（3.3） ----------------

export const StockListQuerySchema = PageQuerySchema.extend({
  categoryId: z.number().int().optional(), // 选大类连带子类
  keyword: searchKeyword(), // search_text 多词 AND（名称/编码/规格/品牌/别名/拼音）
  /** 预警状态筛选：warned=预警中（负/低/高三态并集）+ 行内 warningType 三态 + normal
   *  （正常或未设阈值，含无库存行按 0 计） */
  warning: z.enum(['warned', 'negative', 'low', 'high', 'normal']).optional(),
  brandId: z.number().int().optional(),
  status: productStatusSchema.optional(), // 默认不过滤（停用残货仍需可见可清）
  /** 隐藏零库存行（qty = 0；负库存行不受本项影响恒显示——待补录入库强信号不藏） */
  hideZero: z.boolean().optional(),
});
export type StockListQuery = z.infer<typeof StockListQuerySchema>;

/** 实时库存行（一个商品一行）：warningType negative=负库存（红，待补录入库——2026-10-06
 *  负库存放开：实物已出账未入的台账信号）/ low=低于下限（红，该进货）/ high=高于上限（黄，积压）/ null=正常或未设阈值 */
export const StockItemDtoSchema = z.object({
  productId: z.number(),
  productCode: z.string(),
  productName: z.string(),
  spec: z.string().nullable(),
  brandName: z.string().nullable(),
  categoryName: z.string().nullable(),
  unitName: z.string().nullable(),
  status: productStatusSchema,
  qty: quantityDtoSchema(),
  minStock: quantityDtoSchema().nullable(),
  maxStock: quantityDtoSchema().nullable(),
  warningType: z.enum(['negative', 'low', 'high']).nullable(),
});
export type StockItemDto = z.infer<typeof StockItemDtoSchema>;

// ---------------- 出入库流水 / 库存预警 ----------------

export const InventoryRecordDtoSchema = z.object({
  id: z.number(),
  productCode: z.string(),
  productName: z.string(),
  spec: z.string().nullable(), // 规格型号（商品档案现读；名称/规格平权，独立列）
  changeQty: quantityDtoSchema(), // 负 = 出库/退货方向
  afterQty: quantityDtoSchema(),
  bizType: z.string(),
  bizTypeName: z.string(),
  /** 来源单据 id（多态引用：按 bizType 分派到对应单据详情路由；期初/调整无单据为空） */
  bizId: z.number().nullable(),
  /** 来源单据号（销售出库/冲正 = 销售单号；退货 = 退货单号；盘点 = 盘点单号；期初/调整无单据为空） */
  orderNo: z.string().nullable(),
  /** 客户（仅销售出库/退货/冲正；散客/其他类型为空） */
  customerName: z.string().nullable(),
  remark: z.string().nullable(),
  operatorName: z.string().nullable(),
  createdAt: z.string(),
});

export type InventoryRecordDto = z.infer<typeof InventoryRecordDtoSchema>;

export const InventoryRecordListQuerySchema = PageQuerySchema.extend({
  productId: z.number().int().optional(),
  bizType: z.string().optional(),
  keyword: searchKeyword(), // 商品名/编码
});
export type InventoryRecordListQuery = z.infer<typeof InventoryRecordListQuerySchema>;

export const inventoryContracts = {
  /** 实时库存（商品 × 库存一行一条，含预警状态） */
  stockList: defineEndpoint('POST', '/inventory/stock/list', {
    body: StockListQuerySchema,
    response: PageResultSchema(StockItemDtoSchema).extend({
      /** 顶部汇总条：当前筛选下库存总数量 */
      totals: z.object({ totalQty: quantityDtoSchema() }),
    }),
  }),
  /** 出入库流水（只读，A1 可追溯） */
  recordList: defineEndpoint('POST', '/inventory/records/list', {
    body: InventoryRecordListQuerySchema,
    response: PageResultSchema(InventoryRecordDtoSchema),
  }),
};
