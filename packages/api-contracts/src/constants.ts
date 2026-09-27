// ---------------------------------------------------------------------------
// 跨端常量与枚举（api.md 常量规范：一切跨端字符串常量的唯一事实源）
// 规则：封闭小集合（如用户状态）在 DB 层用 Prisma enum 加约束；
//       开放增长集合（如日志模块/动作）DB 层用 varchar，本文件是取值与中文名的唯一来源。
// 禁止在前后端业务代码里散写字符串字面量。
// ---------------------------------------------------------------------------

// 结算方式（2026-09-27 二态化：现结/赊账，渠道标签退役）：
// - SETTLE_METHODS：资金流水（收付款/采购初始付款）输入域——固定现结
// - ORDER_SETTLE_METHODS：销售单/退换差价输入域——现结（收到钱不问渠道）/ 赊账（退货场景 = 冲减应收）
// - wechat/alipay/bank 为历史存量值：DB/DTO 层照常兼容展示，输入侧不再接受（恢复渠道只需放开这两组）
export const SETTLE_METHODS = ['cash'] as const;

export type SettleMethod = (typeof SETTLE_METHODS)[number];

export const ORDER_SETTLE_METHODS = ['cash', 'credit'] as const;

export type OrderSettleMethod = (typeof ORDER_SETTLE_METHODS)[number];

/** 用户状态（对应 Prisma enum UserStatus） */
export const USER_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];

/** 操作日志模块（开放集合：随里程碑扩充） */
export const LOG_MODULES = {
  AUTH: 'auth',
  SYSTEM: 'system',
  PRODUCT: 'product',
  PARTNER: 'partner',
  PURCHASE: 'purchase',
  SALE: 'sale',
  INVENTORY: 'inventory',
  FUND: 'fund',
} as const;

export type LogModule = (typeof LOG_MODULES)[keyof typeof LOG_MODULES];

export const LOG_MODULE_NAMES: Record<LogModule, string> = {
  auth: '认证',
  system: '系统',
  product: '基础资料',
  partner: '往来单位',
  purchase: '采购',
  sale: '销售',
  inventory: '库存',
  fund: '资金',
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
  UNIT_CREATE: 'unit_create',
  UNIT_UPDATE: 'unit_update',
  UNIT_DELETE: 'unit_delete',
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
  SUPPLIER_CREATE: 'supplier_create',
  SUPPLIER_UPDATE: 'supplier_update',
  SUPPLIER_DELETE: 'supplier_delete',
  CUSTOMER_CREATE: 'customer_create',
  CUSTOMER_UPDATE: 'customer_update',
  CUSTOMER_DELETE: 'customer_delete',
  CUSTOMER_BATCH_DELETE: 'customer_batch_delete',
  PURCHASE_CREATE: 'purchase_create',
  PURCHASE_UPDATE: 'purchase_update',
  PURCHASE_CANCEL: 'purchase_cancel',
  PURCHASE_RECEIPT: 'purchase_receipt',
  PURCHASE_DIRECT_INBOUND: 'purchase_direct_inbound',
  PURCHASE_RETURN_CREATE: 'purchase_return_create',
  PURCHASE_RETURN_CANCEL: 'purchase_return_cancel',
  SALES_CREATE: 'sales_create',
  SALES_EXECUTE: 'sales_execute',
  SALES_UPDATE: 'sales_update',
  SALES_CANCEL: 'sales_cancel',
  SALES_RETURN_CREATE: 'sale_return_create',
  SALES_RETURN_CANCEL: 'sale_return_cancel',
  PAYMENT_CREATE: 'payment_create',
  PAYMENT_UPDATE: 'payment_update',
  PAYMENT_DELETE: 'payment_delete',
  STOCKTAKE_CREATE: 'stocktake_create',
  STOCKTAKE_SAVE: 'stocktake_save',
  STOCKTAKE_CONFIRM: 'stocktake_confirm',
  STOCKTAKE_CANCEL: 'stocktake_cancel',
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
  unit_create: '新增单位',
  unit_update: '编辑单位',
  unit_delete: '删除单位',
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
  supplier_create: '新增供应商',
  supplier_update: '编辑供应商',
  supplier_delete: '删除供应商',
  customer_create: '新增客户',
  customer_update: '编辑客户',
  customer_delete: '删除客户',
  customer_batch_delete: '批量删除客户',
  product_update_price: '商品改价',
  purchase_create: '新增采购单',
  purchase_update: '编辑采购单',
  purchase_cancel: '取消采购单',
  purchase_receipt: '货到入库',
  purchase_direct_inbound: '免单直入',
  purchase_return_create: '新增采购退货',
  purchase_return_cancel: '作废采购退货',
  sales_create: '新增销售单',
  sales_execute: '执行出库',
  sales_update: '编辑销售单',
  sales_cancel: '作废销售单',
  sale_return_create: '新增销售退换货',
  sale_return_cancel: '作废销售退换货',
  payment_create: '登记收付款',
  payment_update: '修改收付款',
  payment_delete: '删除收付款',
  stocktake_create: '新建盘点单',
  stocktake_save: '录入实盘',
  stocktake_confirm: '确认盘点',
  stocktake_cancel: '作废盘点单',
  adjust_create: '报损报溢调整',
};
