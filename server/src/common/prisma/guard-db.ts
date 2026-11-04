import type { ErrorCode } from '@butler/api-contracts';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger';
import { isConcurrencyConflict, isLockTimeout, isPoolConnectTimeout, isPrismaKnownError, isTransientTimeout, isUniqueViolation, PRISMA_CODES } from './prisma-codes.js';

export interface DbGuardMap {
  // 唯一索引冲突（P2002）→ 映射为业务错误
  unique?: { code: ErrorCode; message: string; details?: unknown };
  // 唯一冲突按约束细分的映射（拿不到匹配项时回落到 unique）：一表多唯一索引时用（商品：code 与 dup_key 撞的是两回事）。
  // details 原样进 BizException.bizDetails（2026-11-03）：调用方要凭「确认撞了哪条约束」决策时读它，别从错误码反推——
  // P2002 拿不到 target 时的回落分支与真身同码不同因，靠码判因会把两种冲突混成一种
  uniqueByField?: (target: string) => { code: ErrorCode; message: string; details?: unknown } | undefined;
  // 记录不存在/被并发删除（P2025）→ 映射为业务错误
  notFound?: { code: ErrorCode; message: string };
  // 外键约束冲突（P2003，如"有子分类/被商品引用仍要删除"）→ 映射为业务错误；按列区分时用 fkByField
  fk?: { code: ErrorCode; message: string };
  // 外键冲突按列细分的映射（拿不到匹配项时回落到 fk）：P2003 的 meta.field_name 是约束名
  // （如 products_category_id_fkey），调用方按语义（含 category/unit/brand）分支，别写死整名
  fkByField?: (fieldName: string) => { code: ErrorCode; message: string } | undefined;
  // 并发写冲突（P2034 死锁/序列化失败，raw 侧 P2010）默认映射“请稍后重试”，调用方需要更具体文案时覆盖
  writeConflict?: { code: ErrorCode; message: string };
  // 操作上下文标签，进 warn 日志定位调用方（如 'brandUpdate'）
  context?: string;
}

// Prisma 写竞态兜底（B7）：唯一性交给 DB 唯一索引、存在性交给 P2025，check-then-act 只当快路径；P2002/P2025 在此翻译成 BizException，不漏成 500
export async function guardDb<T>(op: () => Promise<T>, on: DbGuardMap): Promise<T> {
  const tag = on.context ? `[guardDb:${on.context}] ` : '[guardDb] ';
  let result: T;
  try {
    result = await op();
  } catch (e) {
    // P2002（ORM）与 P2010+23505（raw SQL 撞唯一索引，如品牌合并 rekey dup_key）是同一件事：
    // 只有后者能拿到 23505 时才认，不能把 P2010 一律当唯一冲突（真 bug 会被翻译成"重名"）
    if ((on.unique || on.uniqueByField) && isUniqueViolation(e)) {
      // 真实并发冲突或用户撞重名——warn 带原始错误便于排查
      const target = uniqueTarget(e);
      logger.warn(`${tag}唯一性冲突(${target || '未知约束'}): ${e instanceof Error ? e.message : String(e)}`);
      const mapped = on.uniqueByField?.(target) ?? on.unique;
      if (mapped) throw new BizException(mapped.code, mapped.message, mapped.details);
      throw e;
    }
    if (on.notFound && isPrismaKnownError(e, PRISMA_CODES.NOT_FOUND)) {
      logger.warn(`${tag}记录不存在: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(on.notFound.code, on.notFound.message);
    }
    if ((on.fk || on.fkByField) && isPrismaKnownError(e, PRISMA_CODES.FK)) {
      const field = fkFieldName(e);
      logger.warn(`${tag}外键约束(${field || '未知列'}): ${e instanceof Error ? e.message : String(e)}`);
      const mapped = on.fkByField?.(field) ?? on.fk;
      if (mapped) throw new BizException(mapped.code, mapped.message);
      throw e;
    }
    // 并发写冲突（死锁/序列化失败）：不是客户端错误，是「重试即可」的瞬时冲突；此前不认这两个码 → 落到全局过滤器末路，用户看到 500「系统繁忙」且日志里只有 P2034/P2010，运维无法判断是死锁还是库挂了
    if (isConcurrencyConflict(e)) {
      const mapping = on.writeConflict ?? {
        code: ERR.SYSTEM.DATA_CONFLICT,
        message: '数据正被其他操作修改，请稍后重试',
      };
      logger.warn(`${tag}并发写冲突: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(mapping.code, mapping.message);
    }
    // 排队等太久：锁等待超时 55P03 / 交互事务超时 P2028 / 取连接超时 P2024——此前直落全局过滤器 → 500「系统繁忙」+ requestId，用户不知道能重试、日志里也看不出是排队而不是库挂了；分类结构锁的等锁时间计入事务 timeout，所以这是分类写排队时的唯一出口；不读 on.writeConflict——调用方给的通常是领域文案（如「分类结构已变化」），拿它翻译「排队超时」会把原因说错，这里按三类分别给文案
    if (isTransientTimeout(e)) {
      const code = isLockTimeout(e)
        ? '等锁超时（lock_timeout）'
        : isPrismaKnownError(e, PRISMA_CODES.TX_TIMEOUT)
          ? '事务超时（timeout 含排队等锁时间）'
          : '连接池取连接超时';
      logger.warn(`${tag}${code}: ${e instanceof Error ? e.message : String(e)}`);
      // 三类的用户文案分开（2026-11-04）：以前一律「操作繁忙，请稍后重试」，用户与排障都分不清是
      // 「那把锁没等到」「事务活太久」还是「连数据库都没取到」。错误码保持稳定，只有取连接那类换成
      // SYSTEM_UNAVAILABLE——业务一行都没跑，前端可自动重试一次（坑 161 的分档）；另两类业务可能已经开始，
      // 仍然是 SYSTEM_DATA_CONFLICT「稍后重试」，绝不自动重试
      if (isPoolConnectTimeout(e)) {
        throw new BizException(ERR.SYSTEM.UNAVAILABLE, '系统繁忙（数据库连接排队），请稍后重试', {
          retryAfterMs: 5_000,
        });
      }
      throw new BizException(
        ERR.SYSTEM.DATA_CONFLICT,
        isLockTimeout(e) ? '该数据正被其他操作占用，请稍后重试' : '操作等待超时，请稍后重试',
      );
    }
    throw e;
  }
  return result;
}

// P2002 的约束名（取不到返回空串）。meta.target 是列名数组（经典 driver）或约束名（driver adapter），统一成字符串再按语义分支
function uniqueTarget(e: unknown): string {
  const meta = (e as { meta?: Record<string, unknown> }).meta;
  if (!meta) return '';
  const target = meta.target;
  if (Array.isArray(target)) return target.map((t) => String(t)).join(',');
  if (typeof target === 'string') return target;
  const cause = (meta.driverAdapterError as { cause?: { constraint?: { index?: unknown } } } | undefined)
    ?.cause;
  const index = cause?.constraint?.index;
  return typeof index === 'string' ? index : '';
}

// P2003 的约束名（取不到返回空串）。两种形态都要认：
// ① 经典 driver：meta.field_name（约束名或列名）；② Prisma 7 + driver adapter：meta.driverAdapterError.cause.constraint.index，如 products_category_id_fkey
function fkFieldName(e: unknown): string {
  const meta = (e as { meta?: Record<string, unknown> }).meta;
  if (!meta) return '';
  if (typeof meta.field_name === 'string') return meta.field_name;
  const cause = (meta.driverAdapterError as { cause?: { constraint?: { index?: unknown } } } | undefined)
    ?.cause;
  const index = cause?.constraint?.index;
  return typeof index === 'string' ? index : '';
}
