import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../generated/prisma-client/client.js';
import { isPrismaKnownError, PRISMA_CODES } from './prisma-codes.js';

/**
 * Prisma wire 协议词汇单测：常量值锁定与类型化识别。
 * 构造与断言一律用字面量锚定真实 wire 值——常量构造 + 常量断言会让常量
 * 本身写错时测试照样绿（防腐），字面量才锁得住协议。
 */

// 构造 Prisma 已知错误（语义由 code 决定，与真实驱动抛出的同类）
function prismaError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`测试错误 ${code}`, {
    code,
    clientVersion: '0.0.0-test',
    meta: { target: ['name'] },
  });
}

describe('PRISMA_CODES 常量', () => {
  it('错误码值锁定（改动须同步 guardDb 与过滤器语义）', () => {
    assert.equal(PRISMA_CODES.UNIQUE, 'P2002');
    assert.equal(PRISMA_CODES.NOT_FOUND, 'P2025');
    assert.equal(PRISMA_CODES.FK, 'P2003');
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
