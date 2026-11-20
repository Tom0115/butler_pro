// 跨端常量与枚举：一切跨端字符串常量的唯一事实源（封闭小集合在 DB 层用 Prisma enum 约束，开放增长集合用 varchar、取值与中文名的唯一来源在本文件）；禁止前后端业务代码散写字面量；结算方式常量在 fund.ts。

// ---------------- 金额/费率业务常量 ----------------

// 金额值域上限（canonical 文本，decimal(12,2)）：前端输入格上下界等展示/校验用
export const MAX_MONEY_2 = '9999999999.99';

// 折扣率合法范围（百分比语义，100 = 无折扣）
export const MIN_DISCOUNT_RATE = 0.01;
export const MAX_DISCOUNT_RATE = 100;

// 常用税率候选（%，价外税口径）：开单选候选下拉展示清单，非输入约束
export const TAX_RATE_OPTIONS = [13, 9, 6, 3, 1, 0] as const;
export type TaxRate = (typeof TAX_RATE_OPTIONS)[number];
export const DEFAULT_TAX_RATE = 0;

// ---------------- 容量上限 ----------------

// 单据明细行数上限（销售/退货/进货共用）：不是业务规定，而是补「无上限」的洞——此前数组只有 .min(1)，2MB body 允许塞几千行，服务端逐行 insert + 逐商品取库存行锁最终撞 statement_timeout(30s) 或请求超时(45s) 整单回滚，用户只看到「系统繁忙」；500 的依据：正常单据 <20 行、留两个数量级余量，千行级属 Excel 导入场景。
export const ORDER_ITEMS_MAX = 500;

// ---------------- 幂等 scope ----------------

// 需要幂等保护的创建型端点（轻量幂等：idempotency_keys 去重行，唯一键 (user_id, scope, key)）。禁散写字符串。
export const IDEMPOTENCY_SCOPE = {
  SALE_CREATE: 'sale:create',
  SALE_RETURN_CREATE: 'sale:return:create',
  PURCHASE_CREATE: 'purchase:create',
  INVENTORY_ADJUST_CREATE: 'inventory:adjust:create',
  PRODUCT_IMPORT_COMMIT: 'product:import:commit',
} as const;

export type IdempotencyScope = (typeof IDEMPOTENCY_SCOPE)[keyof typeof IDEMPOTENCY_SCOPE];

/** 用户状态（对应 Prisma enum UserStatus） */
export const USER_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];

export const USER_STATUS_NAMES: Record<UserStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

/** 操作日志模块（8 个，封闭集合；日志表 module 用 varchar，取值唯一来源在此） */
export const LOG_MODULES = {
  AUTH: 'auth',
  SYSTEM: 'system',
  PRODUCT: 'product',
  CUSTOMER: 'customer',
  SALE: 'sale',
  PURCHASE: 'purchase',
  INVENTORY: 'inventory',
} as const;

export type LogModule = (typeof LOG_MODULES)[keyof typeof LOG_MODULES];

export const LOG_MODULE_NAMES: Record<LogModule, string> = {
  auth: '认证',
  system: '系统',
  product: '基础资料',
  customer: '客户',
  sale: '销售',
  purchase: '进货',
  inventory: '库存',
};

/** 日志模块下拉选项（前端筛选直接用） */
export const LOG_MODULE_OPTIONS = Object.entries(LOG_MODULE_NAMES).map(
  ([value, label]) => ({ value, label }),
);

/** 操作日志动作（开放集合：随里程碑扩充） */
export const LOG_ACTIONS = {
  LOGIN: 'login',
  LOGIN_FAILED: 'login_failed',
  CHANGE_PASSWORD: 'change_password',
  USER_CREATE: 'user_create',
  USER_UPDATE: 'user_update',
  USER_RESET_PASSWORD: 'user_reset_password',
  USER_TOGGLE_STATUS: 'user_toggle_status',
  BRAND_CREATE: 'brand_create',
  BRAND_UPDATE: 'brand_update',
  BRAND_DELETE: 'brand_delete',
  BRAND_BATCH_STATUS: 'brand_batch_status',
  BRAND_BATCH_DELETE: 'brand_batch_delete',
  UNIT_CREATE: 'unit_create',
  UNIT_UPDATE: 'unit_update',
  UNIT_DELETE: 'unit_delete',
  UNIT_BATCH_STATUS: 'unit_batch_status',
  UNIT_BATCH_DELETE: 'unit_batch_delete',
  CATEGORY_CREATE: 'category_create',
  CATEGORY_UPDATE: 'category_update',
  CATEGORY_SORT: 'category_sort',
  CATEGORY_DELETE: 'category_delete',
  PRODUCT_CREATE: 'product_create',
  PRODUCT_UPDATE: 'product_update',
  PRODUCT_DELETE: 'product_delete',
  PRODUCT_IMPORT: 'product_import',
  PRODUCT_BATCH_CATEGORY: 'product_batch_category',
  PRODUCT_BATCH_STATUS: 'product_batch_status',
  PRODUCT_BATCH_DELETE: 'product_batch_delete',
  PRODUCT_UPDATE_PRICE: 'product_update_price',
  BRAND_ENSURE: 'brand_ensure',
  CUSTOMER_CREATE: 'customer_create',
  CUSTOMER_UPDATE: 'customer_update',
  CUSTOMER_DELETE: 'customer_delete',
  CUSTOMER_BATCH_DELETE: 'customer_batch_delete',
  CUSTOMER_BATCH_STATUS: 'customer_batch_status',
  CUSTOMER_ENSURE: 'customer_ensure',
  SALES_CREATE: 'sales_create',
  SALES_UPDATE: 'sales_update',
  SALES_CANCEL: 'sales_cancel',
  SALES_INVOICE_UPDATE: 'sales_invoice_update',
  SALES_RETURN_CREATE: 'sale_return_create',
  SALES_RETURN_UPDATE: 'sale_return_update',
  SALES_RETURN_CANCEL: 'sale_return_cancel',
  PURCHASE_CREATE: 'purchase_create',
  PURCHASE_UPDATE: 'purchase_update',
  PURCHASE_CANCEL: 'purchase_cancel',
  ADJUST_CREATE: 'adjust_create',
} as const;

export type LogAction = (typeof LOG_ACTIONS)[keyof typeof LOG_ACTIONS];

export const LOG_ACTION_NAMES: Record<LogAction, string> = {
  login: '登录',
  login_failed: '登录失败',
  change_password: '修改密码',
  user_create: '新增用户',
  user_update: '编辑用户',
  user_reset_password: '重置用户密码',
  user_toggle_status: '启用/停用用户',
  brand_create: '新增品牌',
  brand_update: '编辑品牌',
  brand_delete: '删除品牌',
  brand_batch_status: '品牌批量启停',
  brand_batch_delete: '品牌批量删除',
  unit_create: '新增单位',
  unit_update: '编辑单位',
  unit_delete: '删除单位',
  unit_batch_status: '单位批量启停',
  unit_batch_delete: '单位批量删除',
  category_create: '新增分类',
  category_update: '编辑分类',
  category_sort: '分类排序',
  category_delete: '删除分类',
  product_create: '新增商品',
  product_update: '编辑商品',
  product_delete: '删除商品',
  product_import: '商品批量导入',
  product_batch_category: '商品批量改分类',
  product_batch_status: '商品批量启停',
  product_batch_delete: '商品批量删除',
  brand_ensure: '品牌随手建',
  customer_create: '新增客户',
  customer_update: '编辑客户',
  customer_delete: '删除客户',
  customer_batch_delete: '批量删除客户',
  customer_batch_status: '批量启停客户',
  customer_ensure: '客户随手建',
  product_update_price: '商品改价',
  sales_create: '新增销售单',
  sales_update: '编辑销售单',
  sales_cancel: '作废销售单',
  sales_invoice_update: '销售单开票标记',
  sale_return_create: '新增销售退换货',
  sale_return_update: '编辑销售退货单',
  sale_return_cancel: '作废销售退换货',
  purchase_create: '新建进货单',
  purchase_update: '编辑进货单',
  purchase_cancel: '作废进货单',
  adjust_create: '报损报溢调整',
};
