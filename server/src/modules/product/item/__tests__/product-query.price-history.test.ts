import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';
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

const build = (opts: { rows?: ReturnType<typeof historyRow>[]; productExists?: boolean }) => {
  const prisma = {
    $queryRaw: async () => {
      if (opts.productExists === false) return [{ productExists: false }];
      return (opts.rows ?? [historyRow()]).map((r) => ({
        productExists: true,
        id: r.id,
        target: r.target,
        fromPrice: r.fromPrice.toString(),
        toPrice: r.toPrice.toString(),
        username: r.username,
        createdAt: r.createdAt,
      }));
    },
  } as unknown as PrismaService;
  return new ProductQueryService(prisma);
};

describe('ProductQueryService.priceHistory', () => {
  it('历史列表直接读取并格式化为 2 位金额文本', async () => {
    const service = build({});
    const result = await service.priceHistory('42');
    assert.equal(result.list[0].fromPrice, '10.00');
    assert.equal(result.list[0].toPrice, '12.50');
    assert.equal(result.hasMore, false);
  });

  it('空历史时确认商品存在，不存在抛 NOT_FOUND', async () => {
    const service = build({ rows: [], productExists: false });
    await assert.rejects(
      () => service.priceHistory('42'),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.NOT_FOUND,
    );
  });
});
