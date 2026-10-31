// ---------------------------------------------------------------------------
// 响应协议与业务错误码（见需求文档 api.md；公共构件下沉独立文件，禁止内部模块从 index 导入）
// 成功：  { code: 'OK', message: '', data }
// 业务失败：{ code: 错误码, message: '给人看', data: null, details?: '给程序用' }
// ---------------------------------------------------------------------------

/** 表单字段级错误（VALIDATION_FAILED 的 details 结构） */
export interface FieldError {
  field: string;
  message: string;
}

export interface ApiResponse<T> {
  code: string;
  message: string;
  data: T | null;
  details?: FieldError[] | Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// 业务错误码：按模块嵌套组织（访问路径 ERR.PRODUCT.IN_USE），
// 叶子值保持扁平大写下划线（wire format / 日志 / grep 友好），随里程碑扩充
// ---------------------------------------------------------------------------

export const ERR = {
  OK: 'OK',
  SYSTEM: {
    ERROR: 'SYSTEM_ERROR',
    USER_NOT_FOUND: 'SYSTEM_USER_NOT_FOUND',
    ROLE_NOT_FOUND: 'SYSTEM_ROLE_NOT_FOUND',
    CANNOT_DISABLE_SELF: 'SYSTEM_CANNOT_DISABLE_SELF',
    DATA_CONFLICT: 'SYSTEM_DATA_CONFLICT',
    DATA_NOT_FOUND: 'SYSTEM_DATA_NOT_FOUND',
    // 框架层 HttpException 的协议化出口（全局过滤器引用，禁止散写字面量）
    ROUTE_NOT_FOUND: 'SYSTEM_ROUTE_NOT_FOUND',
    REQUEST_INVALID: 'SYSTEM_REQUEST_INVALID',
    // 请求处理超时（TimeoutInterceptor，2026-10-22）：整条请求超过上限
    REQUEST_TIMEOUT: 'SYSTEM_REQUEST_TIMEOUT',
  },
  VALIDATION: {
    FAILED: 'VALIDATION_FAILED',
  },
  AUTH: {
    UNAUTHORIZED: 'AUTH_UNAUTHORIZED',
    FORBIDDEN: 'AUTH_FORBIDDEN',
    BAD_CREDENTIALS: 'AUTH_BAD_CREDENTIALS',
    USERNAME_EXISTS: 'AUTH_USERNAME_EXISTS',
    ACCOUNT_DISABLED: 'AUTH_ACCOUNT_DISABLED',
    TOO_MANY_ATTEMPTS: 'AUTH_TOO_MANY_ATTEMPTS',
    OLD_PASSWORD_WRONG: 'AUTH_OLD_PASSWORD_WRONG',
  },
  PRODUCT: {
    CODE_EXISTS: 'PRODUCT_CODE_EXISTS',
    NAME_DUPLICATED: 'PRODUCT_NAME_DUPLICATED',
    IN_USE: 'PRODUCT_IN_USE',
    NOT_FOUND: 'PRODUCT_NOT_FOUND',
    DUPLICATE_SUSPECT: 'PRODUCT_DUPLICATE_SUSPECT',
    HAS_STOCK: 'PRODUCT_HAS_STOCK',
    // 商品乐观锁冲突（2026-10-31，与 BRAND/UNIT/CATEGORY_VERSION_CONFLICT 同构）：商品档案
    // 编辑表单带 version CAS。此前产品没有版本令牌，差量契约下后保存者会把前者的改名/改价
    // 静默盖掉（审计里看不出丢了什么）；现在陈旧即拒，让用户刷新看当下状态再改。
    VERSION_CONFLICT: 'PRODUCT_VERSION_CONFLICT',
    BRAND_NOT_FOUND: 'PRODUCT_BRAND_NOT_FOUND',
    BRAND_DISABLED: 'PRODUCT_BRAND_DISABLED',
    BRAND_EXISTS: 'PRODUCT_BRAND_EXISTS',
    // 品牌乐观锁冲突（2026-10-28）：改名/改状态带 version CAS，版本陈旧即拒，提示刷新重试
    BRAND_VERSION_CONFLICT: 'PRODUCT_BRAND_VERSION_CONFLICT',
    // 品牌合并源=目标（2026-10-28）：同 id 合并无意义且会把品牌删空，入口即拒
    BRAND_MERGE_SAME: 'PRODUCT_BRAND_MERGE_SAME',
    UNIT_NOT_FOUND: 'PRODUCT_UNIT_NOT_FOUND',
    UNIT_DISABLED: 'PRODUCT_UNIT_DISABLED',
    // 单位重名（2026-10-26）：与 BRAND_EXISTS 同构分域专码——此前品牌/单位共用
    // CODE_EXISTS（字面意为"商品编码已存在"），文案与码对不上，前端无法分域处置
    UNIT_EXISTS: 'PRODUCT_UNIT_EXISTS',
    // 单位乐观锁冲突（2026-10-29）：改名/改状态带 version CAS，版本陈旧即拒，提示刷新重试
    UNIT_VERSION_CONFLICT: 'PRODUCT_UNIT_VERSION_CONFLICT',
    CATEGORY_NOT_FOUND: 'PRODUCT_CATEGORY_NOT_FOUND',
    CATEGORY_HAS_CHILDREN: 'PRODUCT_CATEGORY_HAS_CHILDREN',
    CATEGORY_LEVEL_EXCEEDED: 'PRODUCT_CATEGORY_LEVEL_EXCEEDED',
    // 分类成环（2026-10-30）：把分类移到自身或自己的子孙下。此前复用
    // CATEGORY_LEVEL_EXCEEDED 表达"不能选自己/不能移到子级下"，用户读到的是
    // "超过 5 级"，处置方向完全错（该换位置而不是分层）
    CATEGORY_CYCLE: 'PRODUCT_CATEGORY_CYCLE',
    // 分类乐观锁冲突（2026-10-30，与 BRAND/UNIT_VERSION_CONFLICT 同构）：改名/移动带
    // version，陈旧即拒——不拒的话后保存者会把前者的改名静默覆盖（编辑弹窗拿的是旧快照）
    CATEGORY_VERSION_CONFLICT: 'PRODUCT_CATEGORY_VERSION_CONFLICT',
    // 分类排序时"结构已变化"（2026-10-30）：三种来源（少发同级 / 混入异父 id / 行被并发删除）
    // 此前一律复用 CATEGORY_NOT_FOUND，日志与监控会把"前端视图过期"计成"分类不存在"。
    // 分开后仍是可重试语义（200 + 中文提示），客户端处置不变，但排障能一眼看出是哪一类。
    CATEGORY_STRUCTURE_CHANGED: 'PRODUCT_CATEGORY_STRUCTURE_CHANGED',
  },
  STOCK: {
    INSUFFICIENT: 'STOCK_INSUFFICIENT',
  },
  CUSTOMER: {
    NOT_FOUND: 'CUSTOMER_NOT_FOUND',
    IN_USE: 'CUSTOMER_IN_USE',
    DISABLED: 'CUSTOMER_DISABLED',
  },
  ORDER: {
    NOT_EDITABLE: 'ORDER_NOT_EDITABLE',
    NOT_CANCELLABLE: 'ORDER_NOT_CANCELLABLE',
    // 退货数量超出可退余量（原售量 − 已退量，2026-10-09 纯退货定稿新增拦截）
    RETURN_QTY_EXCEEDED: 'ORDER_RETURN_QTY_EXCEEDED',
    // 已存在录入中的盘点单（2026-10-12 唯一 draft 防线：范围重叠的并行单确认会按
    // 各自旧实盘对最新账面重复调库存——盘点是整批对账动作，真相必须唯一）
    DRAFT_EXISTS: 'ORDER_DRAFT_EXISTS',
    // 挂单已被取回提交或已删除（2026-10-16 挂单并发闸门：开单事务内先删挂单命中 0）
    HOLD_GONE: 'ORDER_HOLD_GONE',
  },
  MONEY: {
    INVALID: 'MONEY_INVALID', // 金额/折扣率输入非法（money.ts fail-fast，服务层转业务错误）
    OUT_OF_RANGE: 'MONEY_OUT_OF_RANGE', // 计算结果超出金额值域护栏（DB decimal(12,2)）
  },
} as const;

type LeafValue<T> = T extends object ? LeafValue<T[keyof T]> : T;
export type ErrorCode = LeafValue<typeof ERR>;
