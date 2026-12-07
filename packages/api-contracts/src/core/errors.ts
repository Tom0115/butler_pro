// 响应协议与业务错误码（backend.md）：成功 { code:'OK', message:'', data }，业务失败 { code, message:'给人看', data:null, details?:'给程序用' }；公共构件下沉独立文件，禁止内部模块从 index 导入。

/** 表单字段级错误（VALIDATION_FAILED 的 details 结构） */
export interface FieldError {
  field: string;
  message: string;
}

export interface ProductNotFoundDetails {
  missingProductIds: string[];
}

export interface ProductDisabledDetails {
  disabledProductIds: string[];
}

export interface ApiResponse<T> {
  code: string;
  message: string;
  data: T | null;
  details?: FieldError[] | Record<string, unknown>;
}

// 业务错误码按模块嵌套组织（访问路径 ERR.PRODUCT.IN_USE），叶子值保持扁平大写下划线（wire format / 日志 / grep 友好），随里程碑扩充。

export const ERR = {
  OK: 'OK',
  SYSTEM: {
    ERROR: 'SYSTEM_ERROR',
    USER_NOT_FOUND: 'SYSTEM_USER_NOT_FOUND',
    USERNAME_EXISTS: 'SYSTEM_USERNAME_EXISTS',
    CANNOT_DISABLE_SELF: 'SYSTEM_CANNOT_DISABLE_SELF',
    // 停用后系统将没有任何启用账号（2026-11-02 无权限码后的账号兜底；前端文案「这是最后一个启用中的账号」）
    LAST_USER: 'SYSTEM_LAST_USER',
    DATA_CONFLICT: 'SYSTEM_DATA_CONFLICT',
    DATA_NOT_FOUND: 'SYSTEM_DATA_NOT_FOUND',
    // 框架层 HttpException 的协议化出口（全局过滤器引用，禁止散写字面量）
    ROUTE_NOT_FOUND: 'SYSTEM_ROUTE_NOT_FOUND',
    REQUEST_INVALID: 'SYSTEM_REQUEST_INVALID',
    // 请求处理超时（TimeoutInterceptor，2026-10-22）：整条请求超过上限
    REQUEST_TIMEOUT: 'SYSTEM_REQUEST_TIMEOUT',
    // 数据库连接排队已满（2026-11-03）：取连接在 DB_CONNECT_TIMEOUT_MS 内没等到，业务一行都没跑。
    // 单列一个码而不是复用 DATA_CONFLICT，是因为前端把 DATA_CONFLICT 当「幂等/版本冲突」渲染（弹窗、提示换键），
    // 而这里的正确动作只有一个：稍等几秒重试
    UNAVAILABLE: 'SYSTEM_UNAVAILABLE',
  },
  VALIDATION: {
    FAILED: 'VALIDATION_FAILED',
  },
  AUTH: {
    UNAUTHORIZED: 'AUTH_UNAUTHORIZED',
    BAD_CREDENTIALS: 'AUTH_BAD_CREDENTIALS',
    OLD_PASSWORD_WRONG: 'AUTH_OLD_PASSWORD_WRONG',
  },
  PRODUCT: {
    CODE_EXISTS: 'PRODUCT_CODE_EXISTS',
    // 编码形态非法（含空格/非白名单字符/没有可搜字符/占用 P+数字保留段）：契约层已拦表单入参，这里兜"逐行构造入参"的入口（导入），保证任何入口建出来的编码过同一份规则（2026-11-02）
    CODE_INVALID: 'PRODUCT_CODE_INVALID',
    NAME_DUPLICATED: 'PRODUCT_NAME_DUPLICATED',
    IN_USE: 'PRODUCT_IN_USE',
    NOT_FOUND: 'PRODUCT_NOT_FOUND',
    DISABLED: 'PRODUCT_DISABLED',
    HAS_STOCK: 'PRODUCT_HAS_STOCK',
    HAS_RECORDS: 'PRODUCT_HAS_RECORDS',
    // 商品乐观锁冲突（与 BRAND/UNIT/CATEGORY_VERSION_CONFLICT 同构）：编辑表单带 version CAS——此前没有版本令牌，差量契约下后保存者会把前者的改名/改价静默盖掉（审计里看不出丢了什么），现在陈旧即拒。
    VERSION_CONFLICT: 'PRODUCT_VERSION_CONFLICT',
    // 改价的期望值不符（2026-11-04）：只有「撤销」这类带 expected* 的调用会给，含义是「我以为现在还是这个价」。
    // 与 VERSION_CONFLICT 分开：改价是行内单字段操作、拿列表行里的 version 当锁会把别人的改名变成「你的改价保存不了」，
    // 所以改价不认 version，只认「我看到的那个价」；细节在 details 里回当前价，前端据此刷新而不是盲目重试
    PRICE_CHANGED: 'PRODUCT_PRICE_CHANGED',
    // 商品 Excel 导入 v2 行级错误（validate/commit 逐行反馈）
    IMPORT_DUP_IN_FILE: 'PRODUCT_IMPORT_DUP_IN_FILE',
    IMPORT_MIN_GT_MAX: 'PRODUCT_IMPORT_MIN_GT_MAX',
    IMPORT_FIELD_INVALID: 'PRODUCT_IMPORT_FIELD_INVALID',
    IMPORT_SYSTEM_ERROR: 'PRODUCT_IMPORT_SYSTEM_ERROR',
  },
  DICTIONARY: {
    BRAND_NOT_FOUND: 'DICTIONARY_BRAND_NOT_FOUND',
    BRAND_DISABLED: 'DICTIONARY_BRAND_DISABLED',
    BRAND_EXISTS: 'DICTIONARY_BRAND_EXISTS',
    // 品牌乐观锁冲突（2026-10-28）：改名/改状态带 version CAS，版本陈旧即拒，提示刷新重试
    BRAND_VERSION_CONFLICT: 'DICTIONARY_BRAND_VERSION_CONFLICT',
    UNIT_NOT_FOUND: 'DICTIONARY_UNIT_NOT_FOUND',
    UNIT_DISABLED: 'DICTIONARY_UNIT_DISABLED',
    // 单位重名：与 BRAND_EXISTS 同构分域专码——此前品牌/单位共用 CODE_EXISTS（字面意为「商品编码已存在」），文案与码对不上，前端无法分域处置
    UNIT_EXISTS: 'DICTIONARY_UNIT_EXISTS',
    // 单位乐观锁冲突（2026-10-29）：改名/改状态带 version CAS，版本陈旧即拒，提示刷新重试
    UNIT_VERSION_CONFLICT: 'DICTIONARY_UNIT_VERSION_CONFLICT',
    CATEGORY_NOT_FOUND: 'DICTIONARY_CATEGORY_NOT_FOUND',
    CATEGORY_HAS_CHILDREN: 'DICTIONARY_CATEGORY_HAS_CHILDREN',
    CATEGORY_LEVEL_EXCEEDED: 'DICTIONARY_CATEGORY_LEVEL_EXCEEDED',
    // 分类成环：把分类移到自身或自己的子孙下——此前复用 CATEGORY_LEVEL_EXCEEDED，用户读到的是「超过 5 级」，处置方向完全错（该换位置而不是分层）
    CATEGORY_CYCLE: 'DICTIONARY_CATEGORY_CYCLE',
    // 分类乐观锁冲突（与 BRAND/UNIT_VERSION_CONFLICT 同构）：改名/移动带 version，陈旧即拒——不拒则后保存者会把前者的改名静默覆盖（编辑弹窗拿的是旧快照）
    CATEGORY_VERSION_CONFLICT: 'DICTIONARY_CATEGORY_VERSION_CONFLICT',
    // 分类容量硬上限（2026-11-11）：结构写（新增/移动）在结构锁内读全表做层级/防环/重名校验，行数超过上限就拒，避免持锁时间与内存随行数无限增长；删除不受限（要能减容）。
    CATEGORY_CAPACITY_EXCEEDED: 'DICTIONARY_CATEGORY_CAPACITY_EXCEEDED',
    CATEGORY_NAME_TOO_LONG: 'DICTIONARY_CATEGORY_NAME_TOO_LONG',
  },
  CUSTOMER: {
    NOT_FOUND: 'CUSTOMER_NOT_FOUND',
    IN_USE: 'CUSTOMER_IN_USE',
    DISABLED: 'CUSTOMER_DISABLED',
    EXISTS: 'CUSTOMER_EXISTS',
    VERSION_CONFLICT: 'CUSTOMER_VERSION_CONFLICT',
  },
  // 销售域（2026-12-06 从 ORDER 域归位）：域文件夹 sales/、端点 /sale/*、模块 sale 三方同名；实体分层对齐 DICTIONARY 三段式（域_实体_场景）——销售单与退货单是两实体，此前共用 ORDER_* 单码仅靠 message 分叉（SALE_ORDER_NOT_FOUND/SALE_RETURN_NOT_FOUND 两条目同一 wire 码），前端/e2e 无法按单据类型分支
  SALE: {
    ORDER_NOT_FOUND: 'SALE_ORDER_NOT_FOUND',
    RETURN_NOT_FOUND: 'SALE_RETURN_NOT_FOUND',
    // 乐观锁冲突（对齐 BRAND/UNIT/CATEGORY_VERSION_CONFLICT 同构）：expectedVersion CAS 陈旧即拒
    ORDER_VERSION_CONFLICT: 'SALE_ORDER_VERSION_CONFLICT',
    RETURN_VERSION_CONFLICT: 'SALE_RETURN_VERSION_CONFLICT',
    // 状态门：completed 才可编辑/可作废（开单即出库两态化）
    ORDER_NOT_EDITABLE: 'SALE_ORDER_NOT_EDITABLE',
    RETURN_NOT_EDITABLE: 'SALE_RETURN_NOT_EDITABLE',
    ORDER_NOT_CANCELLABLE: 'SALE_ORDER_NOT_CANCELLABLE',
    RETURN_NOT_CANCELLABLE: 'SALE_RETURN_NOT_CANCELLABLE',
    // 明细判重两单据共享同一实现（assertNoDuplicateProducts），单码不改双实体分叉
    ITEM_PRODUCT_DUPLICATED: 'SALE_ITEM_PRODUCT_DUPLICATED',
  },
  MONEY: {
    INVALID: 'MONEY_INVALID', // 金额/折扣率输入非法（money.ts fail-fast，服务层转业务错误）
    OUT_OF_RANGE: 'MONEY_OUT_OF_RANGE', // 输入或计算结果超出金额值域护栏（DB decimal(12,2)）
  },
} as const;

type LeafValue<T> = T extends object ? LeafValue<T[keyof T]> : T;
export type ErrorCode = LeafValue<typeof ERR>;
