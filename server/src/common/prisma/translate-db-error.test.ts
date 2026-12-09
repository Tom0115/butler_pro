import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/logger.js';
import { guardDb, translateDbError } from './translate-db-error.js';
import { PRISMA_CODES } from './prisma-codes.js';

function prismaError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`测试错误 ${code}`, {
    code,
    clientVersion: '0.0.0-test',
    meta: { target: ['name'] },
  });
}

describe('translateDbError 域级映射', () => {
  it('P2002 + unique 映射 → BizException 携带业务码与文案', () => {
    const out = translateDbError(
      prismaError(PRISMA_CODES.UNIQUE),
      { unique: { code: ERR.DICTIONARY.BRAND_EXISTS, message: '品牌名称已存在' } },
      'brandCreate',
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.DICTIONARY.BRAND_EXISTS);
    assert.equal(out.bizMessage, '品牌名称已存在');
  });

  it('P2010 + 23505（raw SQL 撞唯一索引）+ unique 映射 → 翻成业务冲突而不是 500', () => {
    const out = translateDbError(
      new Prisma.PrismaClientKnownRequestError('unique violation', {
        code: 'P2010',
        clientVersion: '0.0.0-test',
        meta: { driverAdapterError: { cause: { originalCode: '23505' } } },
      }),
      { unique: { code: ERR.PRODUCT.NAME_DUPLICATED, message: '合并后会出现同名同规格商品' } },
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
  });

  it('P2010 + 23505 但未注册 unique 映射 → 原样直通（不能误译成并发冲突）', () => {
    const err = new Prisma.PrismaClientKnownRequestError('unique violation', {
      code: 'P2010',
      clientVersion: '0.0.0-test',
      meta: { driverAdapterError: { cause: { originalCode: '23505' } } },
    });
    assert.equal(translateDbError(err, {}), err);
  });

  it('P2025 + notFound 映射 → BizException', () => {
    const out = translateDbError(
      prismaError(PRISMA_CODES.NOT_FOUND),
      { notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' } },
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.PRODUCT.NOT_FOUND);
  });

  it('P2003 + fk 映射 → BizException', () => {
    const out = translateDbError(
      prismaError(PRISMA_CODES.FK),
      { fk: { code: ERR.PRODUCT.IN_USE, message: '该品牌正在被使用，无法删除' } },
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.PRODUCT.IN_USE);
  });

  it('P2003 + fkByField 按约束字段分流，不把客户外键误报成商品', () => {
    const err = new Prisma.PrismaClientKnownRequestError('fk violation', {
      code: PRISMA_CODES.FK,
      clientVersion: '0.0.0-test',
      meta: { field_name: 'sales_orders_customer_id_fkey' },
    });
    const out = translateDbError(err, {
      fkByField: (field) =>
        field.includes('customer')
          ? { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' }
          : undefined,
      fk: { code: ERR.PRODUCT.NOT_FOUND, message: '商品在提交瞬间被删除' },
    });
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.CUSTOMER.NOT_FOUND);
  });

  it('P2003 + fkByField 未命中字段时回退 fk 映射', () => {
    const err = new Prisma.PrismaClientKnownRequestError('fk violation', {
      code: PRISMA_CODES.FK,
      clientVersion: '0.0.0-test',
      meta: { field_name: 'sales_order_items_product_id_fkey' },
    });
    const out = translateDbError(err, {
      fkByField: (field) =>
        field.includes('customer')
          ? { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' }
          : undefined,
      fk: { code: ERR.PRODUCT.NOT_FOUND, message: '商品在提交瞬间被删除' },
    });
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.PRODUCT.NOT_FOUND);
  });

  it('统一映射形状：notFound 映射携带 details 直通到 BizException', () => {
    const out = translateDbError(prismaError(PRISMA_CODES.NOT_FOUND), {
      notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除', details: { id: 7 } },
    });
    assert.ok(out instanceof BizException);
    assert.deepEqual(out.bizDetails, { id: 7 });
  });

  it('统一映射形状：fk 映射携带 details 直通到 BizException', () => {
    const out = translateDbError(prismaError(PRISMA_CODES.FK), {
      fk: { code: ERR.PRODUCT.IN_USE, message: '该品牌正在被使用，无法删除', details: { constraint: 'brand' } },
    });
    assert.ok(out instanceof BizException);
    assert.deepEqual(out.bizDetails, { constraint: 'brand' });
  });

  it('登记了 unique 却没映射到目标 → 原错误原样直通（漏到全局过滤器而非错译）', () => {
    const err = prismaError(PRISMA_CODES.UNIQUE);
    assert.equal(
      translateDbError(err, { notFound: { code: ERR.PRODUCT.NOT_FOUND, message: 'x' } }),
      err,
    );
  });

  it('非 Prisma 错误：三类映射齐全也不上翻译，原样直通', () => {
    const err = new Error('boom');
    assert.equal(
      translateDbError(err, {
        unique: { code: ERR.PRODUCT.CODE_EXISTS, message: 'x' },
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: 'x' },
        fk: { code: ERR.PRODUCT.IN_USE, message: 'x' },
      }),
      err,
    );
  });

  it('P2002 的约束名：经典 driver 形态（meta.target 数组）交给 uniqueByField', () => {
    const out = translateDbError(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: PRISMA_CODES.UNIQUE,
        clientVersion: '0.0.0-test',
        meta: { target: ['products_dup_key_key'] },
      }),
      {
        uniqueByField: (field) =>
          field === 'products_dup_key_key'
            ? { code: ERR.PRODUCT.NAME_DUPLICATED, message: '重名', details: { uniqueField: 'dup_key' } }
            : undefined,
        unique: { code: ERR.SYSTEM.ERROR, message: '兜底' },
      },
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
    assert.deepEqual(out.bizDetails, { uniqueField: 'dup_key' });
  });

  it('P2002 的约束名：Prisma 7 driver adapter 形态（meta 无 target，只有 constraint.index）同样识别', () => {
    const out = translateDbError(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: PRISMA_CODES.UNIQUE,
        clientVersion: '0.0.0-test',
        meta: {
          driverAdapterError: {
            name: 'DriverAdapterError',
            cause: {
              originalCode: '23505',
              kind: 'UniqueConstraintViolation',
              constraint: { index: 'products_dup_key_key' },
              table: 'products',
            },
          },
          modelName: 'Product',
        },
      }),
      {
        uniqueByField: (field) =>
          field === 'products_dup_key_key'
            ? { code: ERR.PRODUCT.NAME_DUPLICATED, message: '重名', details: { uniqueField: 'dup_key' } }
            : undefined,
        unique: { code: ERR.SYSTEM.ERROR, message: '兜底' },
      },
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
    assert.deepEqual(out.bizDetails, { uniqueField: 'dup_key' });
  });
});

describe('translateDbError 系统级兜底', () => {
  it('P2034 死锁 → 默认映射为 DATA_CONFLICT 业务码', () => {
    const out = translateDbError(
      new Prisma.PrismaClientKnownRequestError('deadlock', {
        code: 'P2034',
        clientVersion: '0.0.0-test',
        meta: {
          modelName: 'Inventory',
          driverAdapterError: { cause: { originalCode: '40P01' } },
        },
      }),
      {},
      'testDeadlock',
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.SYSTEM.DATA_CONFLICT);
    assert.equal(out.bizMessage, '数据正被其他操作修改，请稍后重试');
  });

  it('P2010 raw 死锁 → 同样识别为并发冲突', () => {
    const out = translateDbError(
      new Prisma.PrismaClientKnownRequestError('deadlock', {
        code: 'P2010',
        clientVersion: '0.0.0-test',
        meta: { driverAdapterError: { cause: { originalCode: '40P01' } } },
      }),
      {},
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.SYSTEM.DATA_CONFLICT);
  });

  it('P2010 非并发原因（语法错 42601）→ 不吞，原样直通到 500', () => {
    const err = new Prisma.PrismaClientKnownRequestError('syntax error', {
      code: 'P2010',
      clientVersion: '0.0.0-test',
      meta: { code: '42601' },
    });
    assert.equal(translateDbError(err, {}), err);
  });

  it('P2028 事务超时 → 200 业务码「操作等待超时」，不是 500', () => {
    const out = translateDbError(prismaError(PRISMA_CODES.TX_TIMEOUT), {}, 'categoryCreate');
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.SYSTEM.DATA_CONFLICT);
    assert.equal(out.bizMessage, '操作等待超时，请稍后重试');
  });

  it('P2024 取连接超时 → SYSTEM_UNAVAILABLE（业务没开始，可自动重试一次）', () => {
    const out = translateDbError(prismaError(PRISMA_CODES.POOL_TIMEOUT), {});
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.SYSTEM.UNAVAILABLE);
    assert.equal(out.bizMessage, '系统繁忙（数据库连接排队），请稍后重试');
    assert.deepEqual(out.bizDetails, { retryAfterMs: 5_000 });
  });

  it('P2010 + 55P03（lock_timeout 到点）→ 「行锁被占用」，且不被当成写冲突', () => {
    const out = translateDbError(
      new Prisma.PrismaClientKnownRequestError(
        'canceling statement due to lock timeout',
        { code: 'P2010', clientVersion: '0.0.0-test', meta: { code: '55P03' } },
      ),
      {},
    );
    assert.ok(out instanceof BizException);
    assert.equal(out.bizCode, ERR.SYSTEM.DATA_CONFLICT);
    assert.equal(out.bizMessage, '该数据正被其他操作占用，请稍后重试');
  });

  it('其它未知 Prisma 码不上翻译（不把 bug 藏成"稍后重试"）', () => {
    const err = prismaError('P2020');
    assert.equal(translateDbError(err, {}), err);
  });
});

describe('guardDb（语句级包装）', () => {
  it('成功路径：op 结果原样直通', async () => {
    const result = await guardDb(async () => 42, {});
    assert.equal(result, 42);
  });

  it('op 抛错 → 经 translateDbError 翻译后重抛', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw prismaError(PRISMA_CODES.UNIQUE);
      }, { unique: { code: ERR.DICTIONARY.BRAND_EXISTS, message: '品牌名称已存在' }, context: 'productCreate' }),
      (e: unknown) =>
        e instanceof BizException && e.bizCode === ERR.DICTIONARY.BRAND_EXISTS,
    );
  });

  it('op 抛非 Prisma 错误 → 原样重抛', async () => {
    const err = new Error('boom');
    await assert.rejects(
      guardDb(async () => {
        throw err;
      }, {}),
      (e: unknown) => e === err,
    );
  });

  it('日志标签按 origin 区分：guardDb 走 [guard:context]', async () => {
    const lines: string[] = [];
    const original = logger.warn;
    logger.warn = (msg: string) => {
      lines.push(msg);
    };
    try {
      await assert.rejects(
        guardDb(async () => {
          throw prismaError(PRISMA_CODES.UNIQUE);
        }, { unique: { code: ERR.DICTIONARY.BRAND_EXISTS, message: '品牌名称已存在' }, context: 'brandCreate' }),
        (e: unknown) => e instanceof BizException,
      );
    } finally {
      logger.warn = original;
    }
    assert.ok(lines[0]?.startsWith('[guard:brandCreate] '), lines[0]);
  });
});
