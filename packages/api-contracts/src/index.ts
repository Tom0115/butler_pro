import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

// ---------------------------------------------------------------------------
// 响应协议（见需求文档 9.3）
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
    BRAND_NOT_FOUND: 'PRODUCT_BRAND_NOT_FOUND',
    UNIT_NOT_FOUND: 'PRODUCT_UNIT_NOT_FOUND',
    CATEGORY_NOT_FOUND: 'PRODUCT_CATEGORY_NOT_FOUND',
    CATEGORY_HAS_CHILDREN: 'PRODUCT_CATEGORY_HAS_CHILDREN',
    CATEGORY_LEVEL_EXCEEDED: 'PRODUCT_CATEGORY_LEVEL_EXCEEDED',
  },
  STOCK: {
    INSUFFICIENT: 'STOCK_INSUFFICIENT',
  },
  PARTNER: {
    SUPPLIER_NOT_FOUND: 'PARTNER_SUPPLIER_NOT_FOUND',
    SUPPLIER_IN_USE: 'PARTNER_SUPPLIER_IN_USE',
    CUSTOMER_NOT_FOUND: 'PARTNER_CUSTOMER_NOT_FOUND',
    CUSTOMER_IN_USE: 'PARTNER_CUSTOMER_IN_USE',
  },
  ORDER: {
    NOT_EDITABLE: 'ORDER_NOT_EDITABLE',
    NOT_CANCELLABLE: 'ORDER_NOT_CANCELLABLE',
  },
  MONEY: {
    INVALID: 'MONEY_INVALID', // 金额/折扣率输入非法（money.ts fail-fast，服务层转业务错误）
    OUT_OF_RANGE: 'MONEY_OUT_OF_RANGE', // 计算结果超出金额值域护栏（DB decimal(12,2)）
  },
} as const;

type LeafValue<T> = T extends object ? LeafValue<T[keyof T]> : T;
export type ErrorCode = LeafValue<typeof ERR>;

// ---------------------------------------------------------------------------
// 公共分页约定已移至 endpoint.ts（此处转发导出保持 API 兼容）
// ---------------------------------------------------------------------------

export {
  PageQuerySchema,
  PageResultSchema,
  type PageQuery,
} from './endpoint.js';

// ---------------------------------------------------------------------------
// 端点定义器（契约模式：method + path + body/response 的 zod schema）
// ---------------------------------------------------------------------------

export * from './endpoint.js';
export * from './permissions.js';
export * from './auth.js';
export * from './system.js';
export * from './constants.js';
export * from './money-schema.js';
export * from './catalog.js';
export * from './product.js';
export * from './partner.js';
export * from './purchase.js';
export * from './sales.js';
export * from './fund.js';
export * from './inventory.js';
export * from './report.js';
// ---------------------------------------------------------------------------
// 首批契约：健康检查
// ---------------------------------------------------------------------------

export const HealthSchema = z.object({
  status: z.literal('ok'),
  time: z.string(), // 'YYYY-MM-DD HH:mm:ss'，见 9.3 时间序列化约定
  version: z.string(),
});

export type Health = z.infer<typeof HealthSchema>;

export const healthContracts = {
  check: defineEndpoint('GET', '/health', { response: HealthSchema }),
};
