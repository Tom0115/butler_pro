import type { ErrorCode } from '@butler/api-contracts';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger';
import { isConcurrencyConflict, isLockTimeout, isPrismaKnownError, isTransientTimeout, PRISMA_CODES } from './prisma-codes.js';

export interface DbGuardMap {
  // 唯一索引冲突（P2002）→ 映射为业务错误
  unique?: { code: ErrorCode; message: string };
  // 记录不存在/被并发删除（P2025）→ 映射为业务错误
  notFound?: { code: ErrorCode; message: string };
  // 外键约束冲突（P2003，如"有子分类/被商品引用仍要删除"）→ 映射为业务错误
  fk?: { code: ErrorCode; message: string };
  // 并发写冲突（P2034 死锁/序列化失败，或 raw 侧 P2010 同因）→ 默认映射为
  // 「请稍后重试」的数据冲突；调用方要给更具体文案时可覆盖
  writeConflict?: { code: ErrorCode; message: string };
  // 操作上下文标签，进 warn 日志定位调用方（如 'brandUpdate'）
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
    // 并发写冲突（死锁/序列化失败）：不是客户端错误，是「重试即可」的瞬时冲突。
    // 之前不认这两个码 → 落到全局过滤器末路，用户看到 500「系统繁忙」且日志里
    // 只有 P2034/P2010，运维无法判断是死锁还是库挂了。
    if (isConcurrencyConflict(e)) {
      const mapping = on.writeConflict ?? {
        code: ERR.SYSTEM.DATA_CONFLICT,
        message: '数据正被其他操作修改，请稍后重试',
      };
      logger.warn(`${tag}并发写冲突: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(mapping.code, mapping.message);
    }
    // 排队等太久（2026-10-30）：锁等待超时（55P03）/交互事务超时（P2028）/取连接超时
    // （P2024）。这三条此前直落全局过滤器 → 500「系统繁忙」+ requestId，用户不知道能重试、
    // 日志里也看不出是排队而不是库挂了。分类结构锁的等锁时间计入事务 timeout，所以这是
    // 分类写排队时的唯一出口。**不读 on.writeConflict**：调用方给的通常是领域文案
    // （如"分类结构已变化"），拿它翻译"排队超时"会把原因说错；这里统一给"操作繁忙"。
    if (isTransientTimeout(e)) {
      const code = isLockTimeout(e)
        ? '等锁超时（lock_timeout）'
        : isPrismaKnownError(e, PRISMA_CODES.TX_TIMEOUT)
          ? '事务超时（timeout 含排队等锁时间）'
          : '连接池取连接超时';
      logger.warn(`${tag}${code}: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(ERR.SYSTEM.DATA_CONFLICT, '操作繁忙，请稍后重试');
    }
    throw e;
  }
  return result;
}
