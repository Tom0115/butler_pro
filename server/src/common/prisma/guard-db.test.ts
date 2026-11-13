import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../exceptions/biz.exception.js';
import { guardDb } from './guard-db.js';
import { PRISMA_CODES } from './prisma-codes.js';

function prismaError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`测试错误 ${code}`, {
    code,
    clientVersion: '0.0.0-test',
    meta: { target: ['name'] },
  });
}

describe('guardDb', () => {
  it('成功路径：op 结果原样直通', async () => {
    const result = await guardDb(async () => 42, {});
    assert.equal(result, 42);
  });

  it('P2002 + unique 映射 → BizException 携带业务码与文案', async () => {

    await assert.rejects(
      guardDb(async () => {
        throw prismaError(PRISMA_CODES.UNIQUE);
      }, { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' } }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.BRAND_EXISTS);
        assert.equal(e.bizMessage, '品牌名称已存在');
        return true;
      },
    );
  });

  it('P2010 + 23505（raw SQL 撞唯一索引）+ unique 映射 → 翻成业务冲突而不是 500', async () => {

    await assert.rejects(
      guardDb(async () => {
        throw new Prisma.PrismaClientKnownRequestError('unique violation', {
          code: 'P2010',
          clientVersion: '0.0.0-test',
          meta: { driverAdapterError: { cause: { originalCode: '23505' } } },
        });
      }, { unique: { code: ERR.PRODUCT.NAME_DUPLICATED, message: '合并后会出现同名同规格商品' } }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
        return true;
      },
    );
  });

  it('P2010 + 23505 但未注册 unique 映射 → 原样直通（不能误译成并发冲突）', async () => {
    const err = new Prisma.PrismaClientKnownRequestError('unique violation', {
      code: 'P2010',
      clientVersion: '0.0.0-test',
      meta: { driverAdapterError: { cause: { originalCode: '23505' } } },
    });
    await assert.rejects(
      guardDb(async () => {
        throw err;
      }, {}),
      (e: unknown) => e === err,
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

  it('P2003 + fkByField 按约束字段分流，不把客户外键误报成商品', async () => {
    const err = new Prisma.PrismaClientKnownRequestError('fk violation', {
      code: PRISMA_CODES.FK,
      clientVersion: '0.0.0-test',
      meta: { field_name: 'sales_orders_customer_id_fkey' },
    });
    await assert.rejects(
      guardDb(async () => {
        throw err;
      }, {
        fkByField: (field) =>
          field.includes('customer')
            ? { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' }
            : undefined,
        fk: { code: ERR.PRODUCT.NOT_FOUND, message: '商品在提交瞬间被删除' },
      }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.CUSTOMER.NOT_FOUND);
        return true;
      },
    );
  });

  it('P2003 + fkByField 未命中字段时回退 fk 映射', async () => {
    const err = new Prisma.PrismaClientKnownRequestError('fk violation', {
      code: PRISMA_CODES.FK,
      clientVersion: '0.0.0-test',
      meta: { field_name: 'sales_order_items_product_id_fkey' },
    });
    await assert.rejects(
      guardDb(async () => {
        throw err;
      }, {
        fkByField: (field) =>
          field.includes('customer')
            ? { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' }
            : undefined,
        fk: { code: ERR.PRODUCT.NOT_FOUND, message: '商品在提交瞬间被删除' },
      }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.NOT_FOUND);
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

  it('P2034 死锁（未声明 writeConflict）→ 默认映射为 DATA_CONFLICT 业务码', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw new Prisma.PrismaClientKnownRequestError('deadlock', {
          code: 'P2034',
          clientVersion: '0.0.0-test',
          meta: {
            modelName: 'Inventory',
            driverAdapterError: { cause: { originalCode: '40P01' } },
          },
        });
      }, { context: 'testDeadlock' }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.SYSTEM.DATA_CONFLICT);
        assert.equal(e.bizMessage, '数据正被其他操作修改，请稍后重试');
        return true;
      },
    );
  });

  it('P2010 raw 死锁 → 同样识别为并发冲突', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw new Prisma.PrismaClientKnownRequestError('deadlock', {
          code: 'P2010',
          clientVersion: '0.0.0-test',
          meta: { driverAdapterError: { cause: { originalCode: '40P01' } } },
        });
      }, {}),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.SYSTEM.DATA_CONFLICT);
        return true;
      },
    );
  });

  it('声明 writeConflict 映射 → 用调用方文案（优先级高于默认）', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw new Prisma.PrismaClientKnownRequestError('deadlock', {
          code: 'P2034',
          clientVersion: '0.0.0-test',
          meta: { driverAdapterError: { cause: { originalCode: '40P01' } } },
        });
      }, { writeConflict: { code: ERR.SYSTEM.REQUEST_TIMEOUT, message: '盘点正被其他操作占用，请稍后重试' } }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.SYSTEM.REQUEST_TIMEOUT);
        assert.equal(e.bizMessage, '盘点正被其他操作占用，请稍后重试');
        return true;
      },
    );
  });

  it('P2010 非并发原因（语法错 42601）→ 不吞，原样直通到 500', async () => {
    const err = new Prisma.PrismaClientKnownRequestError('syntax error', {
      code: 'P2010',
      clientVersion: '0.0.0-test',
      meta: { code: '42601' },
    });
    await assert.rejects(
      guardDb(async () => {
        throw err;
      }, {}),
      (e: unknown) => e === err,
    );
  });
});

describe('guardDb 排队超时（P2028/P2024）', () => {
  it('P2028 事务超时 → 200 业务码「操作等待超时」，不是 500', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw prismaError(PRISMA_CODES.TX_TIMEOUT);
      }, { context: 'categoryCreate' }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.SYSTEM.DATA_CONFLICT);
        assert.equal(e.bizMessage, '操作等待超时，请稍后重试');
        return true;
      },
    );
  });

  it('P2024 取连接超时 → SYSTEM_UNAVAILABLE（业务没开始，可自动重试一次）', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw prismaError(PRISMA_CODES.POOL_TIMEOUT);
      }, {}),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.SYSTEM.UNAVAILABLE);
        assert.equal(e.bizMessage, '系统繁忙（数据库连接排队），请稍后重试');
        assert.deepEqual(e.bizDetails, { retryAfterMs: 5_000 });
        return true;
      },
    );
  });

  it('声明了 writeConflict 领域文案也不覆盖超时：排队 ≠ 这条数据被人改了', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw prismaError(PRISMA_CODES.TX_TIMEOUT);
      }, { writeConflict: { code: ERR.SYSTEM.REQUEST_TIMEOUT, message: '分类结构已变化，请刷新后重试' } }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.SYSTEM.DATA_CONFLICT);
        assert.equal(e.bizMessage, '操作等待超时，请稍后重试');
        return true;
      },
    );
  });

  it('其它未知 Prisma 码不上翻译（不把 bug 藏成"稍后重试"）', async () => {
    const err = prismaError('P2020');
    await assert.rejects(
      guardDb(async () => {
        throw err;
      }, {}),
      (e: unknown) => e === err,
    );
  });

  it('P2002 的约束名：经典 driver 形态（meta.target 数组）交给 uniqueByField', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: PRISMA_CODES.UNIQUE,
          clientVersion: '0.0.0-test',
          meta: { target: ['products_dup_key_key'] },
        });
      }, {
        uniqueByField: (field) =>
          field === 'products_dup_key_key'
            ? { code: ERR.PRODUCT.NAME_DUPLICATED, message: '重名', details: { uniqueField: 'dup_key' } }
            : undefined,
        unique: { code: ERR.SYSTEM.ERROR, message: '兜底' },
      }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
        assert.deepEqual(e.bizDetails, { uniqueField: 'dup_key' });
        return true;
      },
    );
  });

  it('P2002 的约束名：Prisma 7 driver adapter 形态（meta 无 target，只有 constraint.index）同样识别', async () => {

    await assert.rejects(
      guardDb(async () => {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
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
        });
      }, {
        uniqueByField: (field) =>
          field === 'products_dup_key_key'
            ? { code: ERR.PRODUCT.NAME_DUPLICATED, message: '重名', details: { uniqueField: 'dup_key' } }
            : undefined,
        unique: { code: ERR.SYSTEM.ERROR, message: '兜底' },
      }),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
        assert.deepEqual(e.bizDetails, { uniqueField: 'dup_key' });
        return true;
      },
    );
  });

  it('P2010 + 55P03（lock_timeout 到点）→ 「行锁被占用」，且不被当成写冲突', async () => {
    await assert.rejects(
      guardDb(async () => {
        throw new Prisma.PrismaClientKnownRequestError(
          'canceling statement due to lock timeout',
          { code: 'P2010', clientVersion: '0.0.0-test', meta: { code: '55P03' } },
        );
      }, {}),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.SYSTEM.DATA_CONFLICT);

        assert.equal(e.bizMessage, '该数据正被其他操作占用，请稍后重试');
        return true;
      },
    );
  });
});
