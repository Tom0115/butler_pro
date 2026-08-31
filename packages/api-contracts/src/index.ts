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
  },
  STOCK: {
    INSUFFICIENT: 'STOCK_INSUFFICIENT',
  },
  ORDER: {
    NOT_EDITABLE: 'ORDER_NOT_EDITABLE',
    NOT_CANCELLABLE: 'ORDER_NOT_CANCELLABLE',
  },
} as const;

type LeafValue<T> = T extends object ? LeafValue<T[keyof T]> : T;
export type ErrorCode = LeafValue<typeof ERR>;

// ---------------------------------------------------------------------------
// 公共分页 schema（page/pageSize → { list, total }）
// ---------------------------------------------------------------------------

export const PageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type PageQuery = z.infer<typeof PageQuerySchema>;

export function PageResultSchema<T extends z.ZodType>(item: T) {
  return z.object({ list: z.array(item), total: z.number() });
}

// ---------------------------------------------------------------------------
// 端点定义器（契约模式：method + path + body/response 的 zod schema）
// ---------------------------------------------------------------------------

export * from './endpoint.js';
export * from './permissions.js';
export * from './auth.js';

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
