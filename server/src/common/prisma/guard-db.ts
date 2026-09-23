import { Prisma } from '../../generated/prisma-client/client.js';
import type { ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/index.js';

/** guardDb 翻译的三类 Prisma 已知错误码（调用点引用常量，禁止散写魔法串） */
export const PRISMA_CODES = {
  UNIQUE: 'P2002',
  NOT_FOUND: 'P2025',
  FK: 'P2003',
} as const;

/** 类型化识别 Prisma 已知错误码（guardDb 内部与 catch 分支共用，取代鸭子类型判断） */
export function isPrismaKnownError(e: unknown, code: string): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;
}

export interface DbGuardMap {
  /** 唯一索引冲突（P2002）→ 映射为业务错误 */
  unique?: { code: ErrorCode; message: string };
  /** 记录不存在/被并发删除（P2025）→ 映射为业务错误 */
  notFound?: { code: ErrorCode; message: string };
  /** 外键约束冲突（P2003，如"有子分类/被商品引用仍要删除"）→ 映射为业务错误 */
  fk?: { code: ErrorCode; message: string };
  /** 操作上下文标签，进 warn 日志定位调用方（如 'brandUpdate'） */
  context?: string;
}

/**
 * Prisma 写操作竞态兜底（REQUIREMENTS 规则 B7）。
 *
 * 唯一性由 DB 唯一索引兜底、存在性由 P2025 兜底；check-then-act 前置检查
 * 仅作快路径提示，禁止作为正确性保证——并发窗口内的 P2002/P2025 在此
 * 统一翻译为友好的 BizException，而不是漏到全局过滤器变成 500。
 *
 * 已知限制：调用点只声明一种 unique message，若表的唯一索引将来多于一个，
 * 不同字段撞索引会拿到笼统文案；届时按 e.meta.target 细分。
 */
export async function guardDb<T>(op: () => Promise<T>, on: DbGuardMap): Promise<T> {
  const tag = on.context ? `[guardDb:${on.context}] ` : '[guardDb] ';
  let result: T;
  try {
    result = await op();
  } catch (e) {
    if (on.unique && isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
      // 真实并发冲突或用户撞重名——warn 带原始错误便于排查
      logger.warn(`${tag}唯一性冲突: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(on.unique.code, on.unique.message);
    }
    if (on.notFound && isPrismaKnownError(e, PRISMA_CODES.NOT_FOUND)) {
      logger.warn(`${tag}记录不存在: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(on.notFound.code, on.notFound.message);
    }
    if (on.fk && isPrismaKnownError(e, PRISMA_CODES.FK)) {
      logger.warn(`${tag}外键约束: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(on.fk.code, on.fk.message);
    }
    throw e;
  }
  return result;
}
