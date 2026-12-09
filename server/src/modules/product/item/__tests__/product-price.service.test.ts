import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, LOG_ACTIONS, PRODUCT_STATUS } from '@butler/api-contracts';
import type { ProductUpdatePriceDto } from '@butler/api-contracts';
import { MoneyError } from '@butler/money-kernel';
import type { AuthUser } from '../../../../common/security/auth-context.js';
import type { OperationLogService } from '../../../../common/logger/operation-log.service.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';
import { ProductPriceService } from '../product-price.service.js';

const operator: AuthUser = { id: 1n, username: '测试员', name: '测试员', tokenVersion: 0 };

type PriceRowFixture = {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  brandName: string | null;
  unitId: bigint;
  minStock: string | null;
  maxStock: string | null;
  salePrice: string;
  purchasePrice: string | null;
  status: string;
  remark: string | null;
};

const priceRow = (salePrice: string, purchasePrice: string | null): PriceRowFixture => ({
  id: 42n,
  code: 'T2001',
  name: '得力 A4 复印纸',
  spec: null,
  aliases: null,
  categoryId: null,
  brandId: null,
  brandName: null,
  unitId: 1n,
  minStock: null,
  maxStock: null,
  salePrice,
  purchasePrice,
  status: PRODUCT_STATUS.ENABLED,
  remark: null,
});

const detailRow = (salePrice: string, purchasePrice: string | null) => ({
  id: 42n,
  code: 'T2001',
  name: '得力 A4 复印纸',
  aliases: null,
  categoryId: null,
  categoryName: null,
  brandId: null,
  brandName: null,
  spec: null,
  unitId: 1n,
  unitName: '箱',
  salePrice,
  minStock: null,
  maxStock: null,
  status: PRODUCT_STATUS.ENABLED,
  version: 4,
  remark: null,
  purchasePrice,
  createdAt: new Date('2026-11-04T02:00:00.000Z'),
  stockQty: null,
  initialQty: null,
});

const priceDto = (over: Partial<ProductUpdatePriceDto> = {}): ProductUpdatePriceDto =>
  ({ id: '42', ...over }) as ProductUpdatePriceDto;

interface PriceSpy {
  logs: Array<Record<string, unknown>>;
  priceRows: Array<Record<string, unknown>>;
  wrote?: Record<string, unknown>;
  updateQueries: number;
}

const buildPrice = (opts: { locked?: PriceRowFixture[] } = {}) => {
  const spy: PriceSpy = { logs: [], priceRows: [], updateQueries: 0 };
  const locked = () => opts.locked ?? [priceRow('19.90', '12.00')];

  const tx = {
    $queryRaw: async (q: unknown) => {
      const strings = Array.isArray(q)
        ? (q as string[])
        : ((q as { strings?: string[] })?.strings ?? []);
      const sql = strings.join('?');
      if (sql.includes('FOR NO KEY UPDATE')) return locked();
      if (sql.includes('FROM products p')) {
        const salePrice = String((spy.wrote?.salePrice as string | undefined) ?? '19.90');
        const purchasePrice =
          spy.wrote && 'purchasePrice' in spy.wrote
            ? ((spy.wrote.purchasePrice as string | null) ?? null)
            : '12.00';
        return [detailRow(salePrice, purchasePrice)];
      }
      return [];
    },
    product: {
      update: async (args: { data: Record<string, unknown> }) => {
        spy.updateQueries += 1;
        spy.wrote = args.data;
        return priceRow(
          String(args.data.salePrice ?? '19.90'),
          'purchasePrice' in args.data ? ((args.data.purchasePrice as string | null) ?? null) : '12.00',
        );
      },
    },
    productPriceHistory: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        spy.priceRows.push(...data);
        return { count: data.length };
      },
    },
  };

  const prisma = {
    $transaction: async (cb: (txArg: unknown) => Promise<unknown>) => cb(tx),
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
  } as unknown as PrismaService;

  const opLog = {
    log: async (args: Record<string, unknown>) => {
      spy.logs.push(args);
    },
  } as unknown as OperationLogService;

  const svc = new ProductPriceService(prisma, opLog);
  return { svc, spy };
};

const bizCodeOf = (e: unknown): string | undefined => (e as { bizCode?: string }).bizCode;

const auditSnapshotOf = (salePrice: string, purchasePrice: string | null) => ({
  code: 'T2001',
  name: '得力 A4 复印纸',
  spec: null,
  aliases: null,
  categoryId: null,
  brandId: null,
  brandName: null,
  unitId: '1',
  minStock: null,
  maxStock: null,
  salePrice,
  purchasePrice,
  status: PRODUCT_STATUS.ENABLED,
  remark: null,
});

describe('ProductPriceService.updatePrice · 行内改价', () => {
  it('数值相同（19.9 vs 19.90）：不写库、不涨版本、不落历史、不记日志', async () => {
    const { svc, spy } = buildPrice();
    const out = await svc.updatePrice(
      priceDto({ salePrice: '19.9', expectedSalePrice: '19.90' }),
      operator,
    );

    assert.equal(spy.updateQueries, 0);
    assert.deepEqual(spy.priceRows, []);
    assert.deepEqual(spy.logs, []);
    assert.equal(out.salePrice, '19.90');
  });

  it('行内改价拒绝负售价与负进货价（归一在进事务之前）', async () => {
    const { svc, spy } = buildPrice();
    await assert.rejects(
      () => svc.updatePrice(priceDto({ salePrice: '-1', expectedSalePrice: '19.90' }), operator),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
    await assert.rejects(
      () => svc.updatePrice(priceDto({ purchasePrice: '-0.01', expectedPurchasePrice: '10.00' }), operator),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
    assert.equal(spy.updateQueries, 0);
  });

  it('真实改价：写规范化两位、from 取锁内旧值、涨版本、只记真变了的那一项', async () => {
    const { svc, spy } = buildPrice();
    await svc.updatePrice(
      priceDto({ salePrice: '21', expectedSalePrice: '19.90' }),
      operator,
    );

    assert.deepEqual(spy.wrote, { salePrice: '21.00', version: { increment: 1 } });
    assert.deepEqual(spy.priceRows, [
      { productId: 42n, target: 'sale', fromPrice: '19.90', toPrice: '21.00', username: '测试员' },
    ]);
    assert.equal(spy.logs.length, 1);
    assert.equal(spy.logs[0]?.action, LOG_ACTIONS.PRODUCT_UPDATE_PRICE);
    assert.deepEqual(spy.logs[0]?.detail, {
      before: auditSnapshotOf('19.90', '12.00'),
      after: auditSnapshotOf('21.00', '12.00'),
      changed: ['salePrice'],
    });
  });

  it('并发下 from 是锁内读到的值（锁外读到 10、锁内已是 12 时记 12→15）', async () => {
    const { svc, spy } = buildPrice({ locked: [priceRow('12.00', null)] });
    await svc.updatePrice(
      priceDto({ salePrice: '15', expectedSalePrice: '12.00' }),
      operator,
    );

    assert.deepEqual(spy.priceRows, [
      { productId: 42n, target: 'sale', fromPrice: '12.00', toPrice: '15.00', username: '测试员' },
    ]);
  });

  it('商品不存在：NOT_FOUND（锁读无行）', async () => {
    const { svc } = buildPrice({ locked: [] });
    await assert.rejects(
      () => svc.updatePrice(priceDto({ salePrice: '21', expectedSalePrice: '19.90' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.NOT_FOUND,
    );
  });

  it('expectedSalePrice 与锁内值不符：拒（PRICE_CHANGED）并带出当前价，一行都不写', async () => {
    const { svc, spy } = buildPrice();
    await assert.rejects(
      () => svc.updatePrice(priceDto({ salePrice: '30', expectedSalePrice: '18.00' }), operator),
      (e: unknown) => {
        assert.equal(bizCodeOf(e), ERR.PRODUCT.PRICE_CHANGED);
        assert.deepEqual((e as { bizDetails?: unknown }).bizDetails, {
          salePrice: '19.90',
          purchasePrice: '12.00',
        });
        return true;
      },
    );
    assert.equal(spy.updateQueries, 0);
    assert.deepEqual(spy.priceRows, []);
    assert.deepEqual(spy.logs, []);
  });

  it('expectedSalePrice 相符（19.9 vs 19.90 数值相等）：放行', async () => {
    const { svc, spy } = buildPrice();
    await svc.updatePrice(priceDto({ salePrice: '30', expectedSalePrice: '19.9' }), operator);
    assert.deepEqual(spy.wrote, { salePrice: '30.00', version: { increment: 1 } });
  });

  it('expectedPurchasePrice 与锁内值不符：拒（进货价的期望值可以是 null）', async () => {
    const { svc } = buildPrice();
    await assert.rejects(
      () => svc.updatePrice(priceDto({ purchasePrice: '20', expectedPurchasePrice: '9.00' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.PRICE_CHANGED,
    );

    await assert.rejects(
      () => svc.updatePrice(priceDto({ purchasePrice: '20', expectedPurchasePrice: null }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.PRICE_CHANGED,
    );
  });

  it('审计快照与响应同源于锁读与写后行（before 取锁读、after 取写库返回）', async () => {
    const { svc, spy } = buildPrice();
    await svc.updatePrice(
      priceDto({ salePrice: '21', expectedSalePrice: '19.90' }),
      operator,
    );

    const log = spy.logs[0] as { detail: { before: unknown; after: unknown; changed: unknown } };
    assert.deepEqual(log.detail.before, auditSnapshotOf('19.90', '12.00'));
    assert.deepEqual(log.detail.after, auditSnapshotOf('21.00', '12.00'));
    assert.deepEqual(log.detail.changed, ['salePrice']);
  });
});

describe('ProductPriceService.updatePrice · 清空进货价（三态）', () => {
  it('显式 null（=清空）：写库为 null，历史落一条 to=null（不能用 ?? 收口，否则清空无痕）', async () => {
    const { svc, spy } = buildPrice();
    await svc.updatePrice(
      priceDto({ purchasePrice: null, expectedPurchasePrice: '12.00' }),
      operator,
    );

    assert.equal(spy.wrote?.purchasePrice, null);
    assert.deepEqual(spy.priceRows, [
      { productId: 42n, target: 'purchase', fromPrice: '12.00', toPrice: null, username: '测试员' },
    ]);
    assert.deepEqual((spy.logs[0]?.detail as { changed?: unknown }).changed, ['purchasePrice']);
  });

  it('本来就是「未设置」再清空：视为无变更（不写库、不落历史）', async () => {
    const { svc, spy } = buildPrice({ locked: [priceRow('19.90', null)] });
    await svc.updatePrice(
      priceDto({ purchasePrice: null, expectedPurchasePrice: null }),
      operator,
    );

    assert.equal(spy.updateQueries, 0);
    assert.deepEqual(spy.priceRows, []);
    assert.deepEqual(spy.logs, []);
  });

  it('省略 purchasePrice（=不改）：不动进货价，也不落历史', async () => {
    const { svc, spy } = buildPrice();
    await svc.updatePrice(
      priceDto({ salePrice: '21', expectedSalePrice: '19.90' }),
      operator,
    );

    assert.equal(spy.wrote?.purchasePrice, undefined);
    assert.deepEqual(spy.priceRows, [
      { productId: 42n, target: 'sale', fromPrice: '19.90', toPrice: '21.00', username: '测试员' },
    ]);
  });

  it('首次设置进货价（锁内为 null）：落一条 from=null 的历史', async () => {
    const { svc, spy } = buildPrice({ locked: [priceRow('19.90', null)] });
    await svc.updatePrice(
      priceDto({ purchasePrice: '8', expectedPurchasePrice: null }),
      operator,
    );

    assert.equal(spy.wrote?.purchasePrice, '8.00');
    assert.deepEqual(spy.priceRows, [
      { productId: 42n, target: 'purchase', fromPrice: null, toPrice: '8.00', username: '测试员' },
    ]);
  });
});
