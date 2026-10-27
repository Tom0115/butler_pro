// ---------------------------------------------------------------------------
// 跨端常量与枚举（api.md 常量规范：一切跨端字符串常量的唯一事实源）
// 规则：封闭小集合（如用户状态）在 DB 层用 Prisma enum 加约束；
//       开放增长集合（如日志模块/动作）DB 层用 varchar，本文件是取值与中文名的唯一来源。
// 禁止在前后端业务代码里散写字符串字面量。
// 结算方式常量（SETTLEMENT / settlementSchema / SETTLEMENT_NAMES）在 fund.ts（资金往来域）。
// ---------------------------------------------------------------------------

// ---------------- 容量上限 ----------------

// 单据明细行数上限（销售/退货/进货/挂单共用，2026-10-26 zod 收口）。
// 依据不是业务规定（POS 实录单据远不到百行），而是"无上限"本身就是个洞：
// 明细数组此前只有 .min(1)，body 上限 2MB 等于允许单请求塞几千行——服务端会在
// 一个事务里逐行 insert + 逐商品取库存行锁，最终撞 statement_timeout(30s) 或
// 请求超时(45s) 整单回滚，用户看到的是"系统繁忙"而不是"行数太多"。
// 500 的取法：正常单据 <20 行，留两个数量级的余量；千行级已属导入场景（走 Excel 导入端点）。
export const ORDER_ITEMS_MAX = 500;

// 盘点「录入实盘」单次提交的行数上限（2026-10-26）。
// 与 ORDER_ITEMS_MAX 分开取值：盘点是**增量语义**——前端只提交用户本次改过的行
//（StocktakeItemsTable 的 dirtyIds），而全量盘点的总行数由商品档案决定，可达数千。
// 这里卡的是"一次保存能带多少行"，不是单据行数；5000 与 Excel 导出上限同量级，
// 足以覆盖整库盘点的"填完一次保存"，同时挡住 2MB body 下的恶意大包。
export const STOCKTAKE_SAVE_MAX = 5000;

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
  FUND: 'fund',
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
  fund: '资金',
  inventory: '库存',
};

/** 已退役模块的历史行显示别名（只读兜底，禁止写入新行）。
 *  operation_logs 是只增表（铁律 8），历史行的 module 值改不动、也不该改：
 *  partner 是本模块改名前的取值，读取时按同一中文名展示。
 *  与之配套，日志查询的模块筛选必须把别名一并展开（见 log.service），
 *  否则"客户"筛不出这些历史行，显示与筛选不一致。 */
export const LOG_MODULE_NAMES_LEGACY: Record<string, string> = {
  partner: '客户',
};

/** 日志模块下拉选项（前端筛选直接用） */
export const LOG_MODULE_OPTIONS = Object.entries(LOG_MODULE_NAMES).map(
  ([value, label]) => ({ value, label }),
);

/** 模块筛选的取值展开：选单个模块 → 返回该模块 + 其历史别名（无别名即单元素）。
 *  读取侧用 IN(...) 兜住改名前的历史行——显示别名（LOG_MODULE_NAMES_LEGACY）与
 *  筛选展开必须同进同退，缺一侧就会出现"显示客户、按客户筛不到"的观感 bug。 */
export function expandLogModuleFilter(module: string): string[] {
  const legacy = Object.entries(LOG_MODULE_NAMES_LEGACY)
    .filter(([, label]) => label === LOG_MODULE_NAMES[module as LogModule])
    .map(([value]) => value);
  return [module, ...legacy];
}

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
  CUSTOMER_CREATE: 'customer_create',
  CUSTOMER_UPDATE: 'customer_update',
  CUSTOMER_DELETE: 'customer_delete',
  CUSTOMER_BATCH_DELETE: 'customer_batch_delete',
  CUSTOMER_BATCH_STATUS: 'customer_batch_status',
  SALES_CREATE: 'sales_create',
  SALES_UPDATE: 'sales_update',
  SALES_CANCEL: 'sales_cancel',
  SALE_HOLD_DELETE: 'sale_hold_delete',
  SALES_RETURN_CREATE: 'sale_return_create',
  SALES_RETURN_UPDATE: 'sale_return_update',
  SALES_RETURN_CANCEL: 'sale_return_cancel',
  PURCHASE_CREATE: 'purchase_create',
  PURCHASE_UPDATE: 'purchase_update',
  PURCHASE_CANCEL: 'purchase_cancel',
  FUND_PAYMENT_CREATE: 'fund_payment_create',
  FUND_PAYMENT_UPDATE: 'fund_payment_update',
  FUND_PAYMENT_CANCEL: 'fund_payment_cancel',
  FUND_OPENING_CREATE: 'fund_opening_create',
  FUND_OPENING_CANCEL: 'fund_opening_cancel',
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
  customer_create: '新增客户',
  customer_update: '编辑客户',
  customer_delete: '删除客户',
  customer_batch_delete: '批量删除客户',
  customer_batch_status: '批量启停客户',
  product_update_price: '商品改价',
  sales_create: '新增销售单',
  sales_update: '编辑销售单',
  sales_cancel: '作废销售单',
  sale_hold_delete: '删除挂单',
  sale_return_create: '新增销售退换货',
  sale_return_update: '编辑销售退货单',
  sale_return_cancel: '作废销售退换货',
  purchase_create: '新建进货单',
  purchase_update: '编辑进货单',
  purchase_cancel: '作废进货单',
  fund_payment_create: '录收款',
  fund_payment_update: '编辑收款',
  fund_payment_cancel: '作废收款',
  fund_opening_create: '录期初欠款',
  fund_opening_cancel: '作废期初欠款',
  stocktake_create: '新建盘点单',
  stocktake_save: '录入实盘',
  stocktake_confirm: '确认盘点',
  stocktake_cancel: '作废盘点单',
  adjust_create: '报损报溢调整',
};
