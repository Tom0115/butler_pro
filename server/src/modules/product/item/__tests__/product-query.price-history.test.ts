import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { ProductQueryService } from '../product-query.service.js';

const historyRow = () => ({
  id: 7n,
  target: 'sale',
  fromPrice: new Prisma.Decimal('10.00'),
  toPrice: new Prisma.Decimal('12.50'),
  username: '测试员',
  createdAt: new Date('2026-11-13T10:00:00.000Z'),
});

const build = (opts: {
  rows?: ReturnType<typeof historyRow>[];
  productExists?: boolean;
  capture?: { txUsed?: boolean; opts?: unknown };
}) => {
  const capture = opts.capture ?? {};
  const tx = {
    productPriceHistory: {
      findMany: async () => {
        capture.txUsed = true;
        return opts.rows ?? [historyRow()];
      },
    },
    product: {
      findUnique: async () => {
        capture.txUsed = true;
        return opts.productExists === false ? null : { id: 42n };
      },
    },
  };
  const prisma = {
    productPriceHistory: { findMany: async () => [historyRow()] },
    product: { findUnique: async () => ({ id: 42n }) },
    $transaction: async (cb: (t: typeof tx) => Promise<unknown>, options?: unknown) => {
      capture.opts = options;
      return cb(tx);
    },
  } as unknown as PrismaService;
  return { service: new ProductQueryService(prisma), capture };
};

describe('ProductQueryService.priceHistory', () => {
  it('历史列表与商品存在性都读同一个 RepeatableRead 事务', async () => {
    const { service, capture } = build({});
    const result = await service.priceHistory(42);
    assert.equal(capture.txUsed, true);
    assert.deepEqual(capture.opts, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    assert.equal(result.list[0].fromPrice, '10.00');
    assert.equal(result.list[0].toPrice, '12.50');
  });

  it('空历史时仍在同事务内确认商品存在，不存在抛 NOT_FOUND', async () => {
    const { service, capture } = build({ rows: [], productExists: false });
    await assert.rejects(
      () => service.priceHistory(42),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.NOT_FOUND,
    );
    assert.equal(capture.txUsed, true);
  });
});
