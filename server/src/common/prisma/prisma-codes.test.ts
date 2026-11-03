import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  isConcurrencyConflict,
  isPoolConnectTimeout,
  isPrismaKnownError,
  isStatementTimeout,
  originalSqlState,
  PG_CONFLICT_CODES,
  PRISMA_CODES,
} from './prisma-codes.js';

/**
 * Prisma wire 协议词汇单测：常量值锁定与类型化识别。
 * 构造与断言一律用字面量锚定真实 wire 值——常量构造 + 常量断言会让常量
 * 本身写错时测试照样绿（防腐），字面量才锁得住协议。
 */

// 构造 Prisma 已知错误（语义由 code 决定，与真实驱动抛出的同类）
function prismaError(code: string, meta?: Record<string, unknown>): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`测试错误 ${code}`, {
    code,
    clientVersion: '0.0.0-test',
    meta: meta ?? { target: ['name'] },
  });
}

// 死锁形态之一（2026-10-27 实测）：ORM 语句撞死锁 → P2034，原始码藏在
// meta.driverAdapterError.cause.originalCode
function deadlockOrm(): Prisma.PrismaClientKnownRequestError {
  return prismaError('P2034', {
    modelName: 'Inventory',
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: { originalCode: '40P01', originalMessage: 'deadlock detected', kind: 'TransactionWriteConflict' },
    },
  });
}

// 死锁形态之二：raw $queryRaw/$executeRaw 撞死锁 → P2010（不是 P2034）
function deadlockRaw(): Prisma.PrismaClientKnownRequestError {
  return prismaError('P2010', {
    code: '40P01',
    driverAdapterError: { cause: { originalCode: '40P01', originalMessage: 'deadlock detected' } },
  });
}

describe('PRISMA_CODES 常量', () => {
  it('错误码值锁定（改动须同步 guardDb 与过滤器语义）', () => {
    assert.equal(PRISMA_CODES.UNIQUE, 'P2002');
    assert.equal(PRISMA_CODES.NOT_FOUND, 'P2025');
    assert.equal(PRISMA_CODES.FK, 'P2003');
    // 并发写冲突（2026-10-27 补）：漏了这两个码，死锁会落 500「系统繁忙」
    assert.equal(PRISMA_CODES.WRITE_CONFLICT, 'P2034');
    assert.equal(PRISMA_CODES.RAW_QUERY, 'P2010');
  });

  it('PG 原始码值锁定', () => {
    assert.equal(PG_CONFLICT_CODES.DEADLOCK, '40P01');
    assert.equal(PG_CONFLICT_CODES.SERIALIZATION_FAILURE, '40001');
  });
});

describe('isPrismaKnownError', () => {
  it('错误码匹配 → true', () => {
    assert.equal(isPrismaKnownError(prismaError('P2002'), 'P2002'), true);
  });

  it('错误码不同 / 普通错误 / 非对象 → false', () => {
    assert.equal(isPrismaKnownError(prismaError('P2002'), 'P2025'), false);
    assert.equal(isPrismaKnownError(new Error('x'), 'P2002'), false);
    assert.equal(isPrismaKnownError('P2002', 'P2002'), false);
    assert.equal(isPrismaKnownError(null, 'P2002'), false);
  });
});

describe('originalSqlState', () => {
  it('adapter 路径：从 meta.driverAdapterError.cause.originalCode 取', () => {
    assert.equal(originalSqlState(deadlockOrm()), '40P01');
    assert.equal(originalSqlState(deadlockRaw()), '40P01');
  });

  it('老路径：从 meta.code 取', () => {
    assert.equal(originalSqlState(prismaError('P2010', { code: '40001' })), '40001');
  });

  it('取不到 / 非 Prisma 错误 → null', () => {
    assert.equal(originalSqlState(prismaError('P2002')), null);
    assert.equal(originalSqlState(new Error('x')), null);
    assert.equal(originalSqlState(null), null);
  });
});

describe('isConcurrencyConflict', () => {
  it('P2034 + 40P01（ORM 死锁）→ true', () => {
    assert.equal(isConcurrencyConflict(deadlockOrm()), true);
  });

  it('P2010 + 40P01（raw 死锁）→ true', () => {
    assert.equal(isConcurrencyConflict(deadlockRaw()), true);
  });

  it('P2034 + 40001（序列化失败）→ true', () => {
    const e = prismaError('P2034', {
      driverAdapterError: { cause: { originalCode: '40001', kind: 'TransactionWriteConflict' } },
    });
    assert.equal(isConcurrencyConflict(e), true);
  });

  it('P2034 取不到原始码 → true（该码本就专指写冲突）', () => {
    assert.equal(isConcurrencyConflict(prismaError('P2034')), true);
  });

  it('P2010 但原始码不是并发冲突（如语法错）→ false（该冒到 500 的让它冒）', () => {
    const e = prismaError('P2010', { code: '42601' });
    assert.equal(isConcurrencyConflict(e), false);
  });

  it('P2010 取不到原始码 → false（raw 通用码，别把真 bug 翻译成"请稍后重试"）', () => {
    // 实测成因（2026-10-30）：$queryRaw 反序列化 void 列失败 → P2010 且 Code 为 N/A
    assert.equal(isConcurrencyConflict(prismaError('P2010', {})), false);
  });

  it('其他 Prisma 码 / 普通错误 → false', () => {
    assert.equal(isConcurrencyConflict(prismaError('P2002')), false);
    assert.equal(isConcurrencyConflict(prismaError('P2025')), false);
    assert.equal(isConcurrencyConflict(new Error('x')), false);
    assert.equal(isConcurrencyConflict(null), false);
  });
});

describe('语句超时 / 取连接超时识别（2026-11-03 预算下推后新增）', () => {
  // 57014 必须单独认：不认就会掉进 500「系统繁忙」，把可重试的「查询跑太久了」变成误报
  it('P2010 + 57014（statement_timeout 取消语句）→ isStatementTimeout true', () => {
    const e = prismaError('P2010', { code: '57014' });
    assert.equal(isStatementTimeout(e), true);
    assert.equal(isConcurrencyConflict(e), false, '取消语句不是写冲突，不能翻译成「数据正被修改」');
  });

  it('取不到 SQLSTATE 时按 pg 原文识别（canceling statement due to statement timeout）', () => {
    // 驱动有些路径只留文案（例如 P2010 的 meta 里没有 originalCode）
    const e = new Error('canceling statement due to statement timeout');
    assert.equal(isStatementTimeout(e), true);
  });

  it('其它错误不误判成语句超时', () => {
    assert.equal(isStatementTimeout(prismaError('P2002')), false);
    assert.equal(isStatementTimeout(new Error('boom')), false);
    assert.equal(isStatementTimeout(null), false);
  });

  // pg.Pool 的 connectionTimeoutMillis 到点抛的是普通 Error（不是 Prisma 已知码），只能按文案认
  it('pg 取连接排队超时（普通 Error）→ isPoolConnectTimeout true', () => {
    assert.equal(isPoolConnectTimeout(new Error('timeout exceeded when trying to connect')), true);
  });

  it('P2024（Prisma 侧取连接超时）→ isPoolConnectTimeout true，且仍算瞬时超时', () => {
    const e = prismaError('P2024');
    assert.equal(isPoolConnectTimeout(e), true);
    assert.equal(isStatementTimeout(e), false);
  });

  it('其它错误不误判成取连接超时', () => {
    assert.equal(isPoolConnectTimeout(prismaError('P2002')), false);
    assert.equal(isPoolConnectTimeout(new Error('connection refused')), false);
  });
});
