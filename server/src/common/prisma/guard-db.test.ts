import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../exceptions/biz.exception.js';
import { guardDb, isPrismaKnownError, PRISMA_CODES } from './guard-db.js';

/**
 * guardDb 竞态兜底单测（铁律 13 的兜底工具自身必须可回归）：
 * 三类已知错误码的映射翻译、未注册映射/非 Prisma 错误的原样直通、isPrismaKnownError 识别。
 * PrismaClientKnownRequestError 可直接实例化，无需真库。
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
  it('错误码值锁定（改动须同步 guardDb 语义）', () => {
    assert.equal(PRISMA_CODES.UNIQUE, 'P2002');
    assert.equal(PRISMA_CODES.NOT_FOUND, 'P2025');
    assert.equal(PRISMA_CODES.FK, 'P2003');
  });
});

describe('guardDb', () => {
  it('成功路径：op 结果原样直通', async () => {
    const result = await guardDb(async () => 42, {});
    assert.equal(result, 42);
  });

  it('P2002 + unique 映射 → BizException 携带业务码与文案', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw prismaError(PRISMA_CODES.UNIQUE);
      }, { unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '品牌名称已存在' } }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.CODE_EXISTS);
        assert.equal(e.bizMessage, '品牌名称已存在');
        return true;
      },
    );
  });

  it('P2025 + notFound 映射 → BizException', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw prismaError(PRISMA_CODES.NOT_FOUND);
      }, { notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' } }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.NOT_FOUND);
        return true;
      },
    );
  });

  it('P2003 + fk 映射 → BizException', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw prismaError(PRISMA_CODES.FK);
      }, { fk: { code: ERR.PRODUCT.IN_USE, message: '该品牌正在被使用，无法删除' } }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.IN_USE);
        return true;
      },
    );
  });

  it('未注册对应映射：原错误原样直通（漏到全局过滤器而非错译）', async () => {
    const err = prismaError(PRISMA_CODES.UNIQUE);
    await assert.rejects(
      guardDb(async () => {
        throw err;
      }, { notFound: { code: ERR.PRODUCT.NOT_FOUND, message: 'x' } }),
      (e: unknown) => e === err,
    );
  });

  it('非 Prisma 错误：三类映射齐全也不上翻译，原样直通', async () => {
    const err = new Error('boom');
    await assert.rejects(
      guardDb(async () => {
        throw err;
      }, {
        unique: { code: ERR.PRODUCT.CODE_EXISTS, message: 'x' },
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: 'x' },
        fk: { code: ERR.PRODUCT.IN_USE, message: 'x' },
      }),
      (e: unknown) => e === err,
    );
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
