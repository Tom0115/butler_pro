import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma, type PrismaClient } from '../../generated/prisma-client/client.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { formatDate } from '../../common/utils/date.js';
import {
  decodeOrderNoSeq,
  formatSaleOrderNo,
  nextSaleOrderNo,
  ORDER_NO_SEQ_MAX,
  resolveOrderNoDay,
  resolveOrderNoScope,
  type OrderNoRootDb,
  type SaleOrderNoKind,
  type SaleOrderNoScope,
} from './sale-order-no.js';

type AssertTrue<T extends true> = T;
type RootPrismaAccepted = AssertTrue<PrismaClient extends OrderNoRootDb ? true : false>;
type PrismaServiceAccepted = AssertTrue<PrismaService extends OrderNoRootDb ? true : false>;
type TransactionClientRejected = AssertTrue<
  Prisma.TransactionClient extends OrderNoRootDb ? false : true
>;

type CapturedQuery = {
  sql: string;
  values: unknown[];
};

function stubRootDb(handler: () => Promise<unknown[]>) {
  const calls: CapturedQuery[] = [];
  const db: OrderNoRootDb = {
    $connect: (async () => {
      throw new Error('取号不得主动调用 $connect');
    }) as OrderNoRootDb['$connect'],
    $queryRaw: ((strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ sql: strings.join('?'), values });
      return handler();
    }) as OrderNoRootDb['$queryRaw'],
  };
  return { db, calls };
}

function prismaKnownError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`mock ${code}`, {
    code,
    clientVersion: '0.0.0-test',
  });
}

describe('sale-order-no 零 IO 规则与格式化层', () => {
  it('编译期类型防线：接受根客户端并拒绝 TransactionClient', () => {
    const guards: [RootPrismaAccepted, PrismaServiceAccepted, TransactionClientRejected] = [
      true,
      true,
      true,
    ];
    assert.deepEqual(guards, [true, true, true]);
  });

  it('resolveOrderNoScope：映射单据类型并拒收未知键或原型键', () => {
    assert.equal(resolveOrderNoScope('order'), 'XS');
    assert.equal(resolveOrderNoScope('return'), 'TH');
    for (const bad of ['sales_orders', 'sale_return_orders', '', 'toString', 'constructor']) {
      assert.throws(() => resolveOrderNoScope(bad as SaleOrderNoKind), /未知单据取号类型/);
    }
  });

  it('resolveOrderNoDay：严格按东八区切日并拒收无效时间', () => {
    assert.equal(resolveOrderNoDay(new Date('2026-12-08T15:59:59.999Z')), '2026-12-08');
    assert.equal(resolveOrderNoDay(new Date('2026-12-08T16:00:00.000Z')), '2026-12-09');
    assert.equal(resolveOrderNoDay(new Date('2024-02-28T16:00:00.000Z')), '2024-02-29');
    assert.throws(() => resolveOrderNoDay(new Date('invalid')), /取号时间无效/);
    assert.throws(() => resolveOrderNoDay('2026-12-08' as unknown as Date), /取号时间无效/);
  });

  it('decodeOrderNoSeq：只接受单行 INT4 正整数序号', () => {
    assert.equal(decodeOrderNoSeq([{ seq: 1 }], 'XS', '2026-12-08'), 1);
    assert.equal(decodeOrderNoSeq([{ seq: ORDER_NO_SEQ_MAX }], 'TH', '2026-12-08'), ORDER_NO_SEQ_MAX);

    assert.throws(() => decodeOrderNoSeq([], 'XS', '2026-12-08'), /返回行数异常/);
    assert.throws(() => decodeOrderNoSeq([{ seq: 1 }, { seq: 2 }], 'XS', '2026-12-08'), /返回行数异常/);

    for (const badRow of [
      null,
      {},
      { seq: undefined },
      { seq: null },
      { seq: '1' },
      { seq: 0 },
      { seq: -1 },
      { seq: 1.5 },
      { seq: Number.NaN },
      { seq: ORDER_NO_SEQ_MAX + 1 },
    ]) {
      assert.throws(() => decodeOrderNoSeq([badRow], 'XS', '2026-12-08'), /单号序号非法/);
    }
  });

  it('formatSaleOrderNo：4 位左补零、超 4 位不截断，拒收非法前缀/日期/序号', () => {
    assert.equal(formatSaleOrderNo('XS', '2026-12-08', 1), 'XS20261208-0001');
    assert.equal(formatSaleOrderNo('TH', '2026-12-08', 7), 'TH20261208-0007');
    assert.equal(formatSaleOrderNo('XS', '2026-12-08', 12345), 'XS20261208-12345');
    const maxNo = formatSaleOrderNo('XS', '2026-12-08', ORDER_NO_SEQ_MAX);
    assert.equal(maxNo, 'XS20261208-2147483647');
    assert.ok(maxNo.length <= 32);

    assert.throws(() => formatSaleOrderNo('ZZ' as SaleOrderNoScope, '2026-12-08', 1), /未知单号前缀/);
    assert.throws(() => formatSaleOrderNo('XS', '2026-02-30', 1), /取号日期非法/);
    assert.throws(() => formatSaleOrderNo('XS', '20261208', 1), /取号日期非法/);
    assert.throws(() => formatSaleOrderNo('XS', '2026-12-08', 0), /单号序号非法/);
    assert.throws(() => formatSaleOrderNo('XS', '2026-12-08', -1), /单号序号非法/);
    assert.throws(() => formatSaleOrderNo('XS', '2026-12-08', ORDER_NO_SEQ_MAX + 1), /单号序号非法/);
  });
});

describe('nextSaleOrderNo（事务外根连接原子取号）', () => {
  it('按注入时钟与单据种类绑定参数并拼装单号', async () => {
    const { db, calls } = stubRootDb(async () => [{ seq: 7 }]);
    const no = await nextSaleOrderNo(db, 'order', {
      now: new Date('2026-12-08T16:00:00.000Z'),
    });
    assert.equal(no, 'XS20261209-0007');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].values, ['XS', '2026-12-09']);
    assert.match(calls[0].sql, /INSERT INTO order_no_counters \(scope, day, seq\)/);
    assert.match(calls[0].sql, /ON CONFLICT \(scope, day\)/);
    assert.match(calls[0].sql, /RETURNING seq/);
  });

  it('退货单走 TH 前缀且省略 now 时使用东八区当日', async () => {
    const beforeDay = formatDate(new Date());
    const { db, calls } = stubRootDb(async () => [{ seq: 1 }]);
    const no = await nextSaleOrderNo(db, 'return');
    const afterDay = formatDate(new Date());
    const allowed = new Set([
      `TH${beforeDay.replace(/-/g, '')}-0001`,
      `TH${afterDay.replace(/-/g, '')}-0001`,
    ]);
    assert.ok(allowed.has(no), `期望 ${[...allowed].join(' 或 ')}，实际 ${no}`);
    assert.equal(calls[0].values[0], 'TH');
  });

  it('非法单据类型或无效时间在碰库前快速失败', async () => {
    const { db, calls } = stubRootDb(async () => [{ seq: 1 }]);
    await assert.rejects(
      () => nextSaleOrderNo(db, 'sales_orders' as SaleOrderNoKind),
      /未知单据取号类型/,
    );
    await assert.rejects(
      () => nextSaleOrderNo(db, 'order', { now: new Date('bad') }),
      /取号时间无效/,
    );
    assert.equal(calls.length, 0);
  });

  it('计数器返回空行或负数时拒绝，不产出坏单号', async () => {
    await assert.rejects(
      () => nextSaleOrderNo(stubRootDb(async () => []).db, 'order'),
      /返回行数异常/,
    );
    await assert.rejects(
      () => nextSaleOrderNo(stubRootDb(async () => [{ seq: -1 }]).db, 'order'),
      /单号序号非法/,
    );
  });

  it('数据库超时或并发异常经 guardDb 统一翻译为 BizException', async () => {
    const { db: conflictDb } = stubRootDb(async () => {
      throw prismaKnownError(PRISMA_CODES.WRITE_CONFLICT);
    });
    await assert.rejects(
      () => nextSaleOrderNo(conflictDb, 'order'),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.SYSTEM.DATA_CONFLICT,
    );

    const { db: poolDb } = stubRootDb(async () => {
      throw prismaKnownError(PRISMA_CODES.POOL_TIMEOUT);
    });
    await assert.rejects(
      () => nextSaleOrderNo(poolDb, 'return'),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.SYSTEM.UNAVAILABLE,
    );
  });
});
