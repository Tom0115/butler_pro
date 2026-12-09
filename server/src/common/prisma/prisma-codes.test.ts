import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  isConcurrencyConflict,
  isLockTimeout,
  isPoolAcquireTimeout,
  isPrismaKnownError,
  isStatementTimeout,
  isUniqueViolation,
  isWaitTimeout,
  PG_SQLSTATE,
  PRISMA_CODES,
} from './prisma-codes.js';

function prismaError(code: string, meta?: Record<string, unknown>): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`测试错误 ${code}`, {
    code,
    clientVersion: '0.0.0-test',
    meta: meta ?? { target: ['name'] },
  });
}

function deadlockOrm(): Prisma.PrismaClientKnownRequestError {
  return prismaError('P2034', {
    modelName: 'Inventory',
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: { originalCode: '40P01', originalMessage: 'deadlock detected', kind: 'TransactionWriteConflict' },
    },
  });
}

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

    assert.equal(PRISMA_CODES.WRITE_CONFLICT, 'P2034');
    assert.equal(PRISMA_CODES.RAW_QUERY, 'P2010');
  });
});

describe('PG_SQLSTATE 常量', () => {
  it('SQLSTATE 值锁定（改动须同步唯一索引/写冲突/等锁三类判定语义）', () => {
    assert.equal(PG_SQLSTATE.UNIQUE_VIOLATION, '23505');
    assert.equal(PG_SQLSTATE.DEADLOCK, '40P01');
    assert.equal(PG_SQLSTATE.SERIALIZATION_FAILURE, '40001');
    assert.equal(PG_SQLSTATE.LOCK_NOT_AVAILABLE, '55P03');
    assert.equal(PG_SQLSTATE.STATEMENT_CANCELED, '57014');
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

describe('原始 SQLSTATE 提取（已私有，全部经语义判定件断言）', () => {
  it('adapter 路径：ORM P2034 与 raw P2010 的 driverAdapterError.cause.originalCode 都取得到', () => {
    assert.equal(isConcurrencyConflict(deadlockOrm()), true);
    assert.equal(isConcurrencyConflict(deadlockRaw()), true);
  });

  it('老路径：raw 的 meta.code 同样取得到（40001 → 写冲突、57014 → 语句超时）', () => {
    assert.equal(isConcurrencyConflict(prismaError('P2010', { code: '40001' })), true);
    assert.equal(isStatementTimeout(prismaError('P2010', { code: '57014' })), true);
  });

  it('双路径并存时 adapter 原始码优先于 meta.code', () => {
    const e = prismaError('P2010', {
      code: '40001',
      driverAdapterError: { cause: { originalCode: '57014' } },
    });
    assert.equal(isStatementTimeout(e), true, '优先取到的 57014 是取消语句');
    assert.equal(isConcurrencyConflict(e), false, '不能顺着 meta.code 的 40001 误判成写冲突');
  });

  it('取不到任何原始码 → 判定件拿到 null（isLockTimeout 直接钉死 null 路径）', () => {
    assert.equal(isLockTimeout(prismaError('P2002')), false);
    assert.equal(isLockTimeout(prismaError('P2010', {})), false);
  });

  it('非 Prisma 错误 / null → 守卫兜住不炸、判 false', () => {
    assert.equal(isLockTimeout(new Error('x')), false);
    assert.equal(isLockTimeout(null), false);
    assert.equal(isLockTimeout('55P03'), false);
  });
});

describe('isUniqueViolation', () => {
  it('P2002 → true', () => {
    assert.equal(isUniqueViolation(prismaError('P2002')), true);
  });

  it('P2010 + 23505（raw SQL 撞唯一索引）→ true', () => {
    const e = prismaError('P2010', {
      driverAdapterError: { cause: { originalCode: PG_SQLSTATE.UNIQUE_VIOLATION } },
    });
    assert.equal(isUniqueViolation(e), true);
  });

  it('P2010 其他原始码 / 其他 Prisma 码 / 普通错误 → false', () => {
    assert.equal(isUniqueViolation(prismaError('P2010', { code: '42601' })), false);
    assert.equal(isUniqueViolation(prismaError('P2025')), false);
    assert.equal(isUniqueViolation(new Error('x')), false);
    assert.equal(isUniqueViolation(null), false);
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
    assert.equal(isConcurrencyConflict(prismaError('P2010', {})), false);
  });

  it('其他 Prisma 码 / 普通错误 → false', () => {
    assert.equal(isConcurrencyConflict(prismaError('P2002')), false);
    assert.equal(isConcurrencyConflict(prismaError('P2025')), false);
    assert.equal(isConcurrencyConflict(new Error('x')), false);
    assert.equal(isConcurrencyConflict(null), false);
  });
});

describe('isLockTimeout', () => {
  it('P2010 + 55P03（lock_timeout 到点）→ true', () => {
    const e = prismaError('P2010', { code: PG_SQLSTATE.LOCK_NOT_AVAILABLE });
    assert.equal(isLockTimeout(e), true);
  });

  it('其余一律 false（死锁、语句取消、事务超时都不算等锁）', () => {
    assert.equal(isLockTimeout(deadlockOrm()), false);
    assert.equal(isLockTimeout(prismaError('P2010', { code: '57014' })), false);
    assert.equal(isLockTimeout(prismaError('P2028')), false);
  });
});

describe('语句超时 / 取连接超时识别（2026-11-03 预算下推后新增）', () => {

  it('P2010 + 57014（statement_timeout 取消语句）→ isStatementTimeout true', () => {
    const e = prismaError('P2010', { code: '57014' });
    assert.equal(isStatementTimeout(e), true);
    assert.equal(isConcurrencyConflict(e), false, '取消语句不是写冲突，不能翻译成「数据正被修改」');
  });

  it('取不到 SQLSTATE 时按 pg 原文识别（canceling statement due to statement timeout）', () => {

    const e = new Error('canceling statement due to statement timeout');
    assert.equal(isStatementTimeout(e), true);
  });

  it('其它错误不误判成语句超时', () => {
    assert.equal(isStatementTimeout(prismaError('P2002')), false);
    assert.equal(isStatementTimeout(new Error('boom')), false);
    assert.equal(isStatementTimeout(null), false);
  });

  it('pg 取连接排队超时（普通 Error）→ isPoolAcquireTimeout true', () => {
    assert.equal(isPoolAcquireTimeout(new Error('timeout exceeded when trying to connect')), true);
  });

  it('P2024（Prisma 侧取连接超时）→ isPoolAcquireTimeout true，且仍算瞬时超时', () => {
    const e = prismaError('P2024');
    assert.equal(isPoolAcquireTimeout(e), true);
    assert.equal(isStatementTimeout(e), false);
  });

  it('其它错误不误判成取连接超时', () => {
    assert.equal(isPoolAcquireTimeout(prismaError('P2002')), false);
    assert.equal(isPoolAcquireTimeout(new Error('connection refused')), false);
  });
});

describe('isWaitTimeout', () => {
  it('三腿全中：P2028 / P2024 / 55P03 → true', () => {
    assert.equal(isWaitTimeout(prismaError('P2028')), true);
    assert.equal(isWaitTimeout(prismaError('P2024')), true);
    assert.equal(isWaitTimeout(prismaError('P2010', { code: '55P03' })), true);
  });

  it('语句取消 57014 不算等锁（过滤器对语句超时另有专用响应）', () => {
    assert.equal(isWaitTimeout(prismaError('P2010', { code: '57014' })), false);
  });

  it('唯一冲突 / 写冲突 / 普通错误 → false', () => {
    assert.equal(isWaitTimeout(prismaError('P2002')), false);
    assert.equal(isWaitTimeout(deadlockOrm()), false);
    assert.equal(isWaitTimeout(new Error('x')), false);
    assert.equal(isWaitTimeout(null), false);
  });
});
