import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_CODE_RESERVED_MESSAGE,
  ERR,
  LOG_ACTIONS,
  PRODUCT_STATUS,
  STOCK_RANGE_MESSAGE_TEXT,
  UNIT_STATUS,
} from '@butler/api-contracts';
import type { ProductUpdateDto, ProductUpdatePriceDto } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import type { AuthUser } from '../../../auth/auth.decorators.js';
import type { InventoryService } from '../../../inventory/stock/inventory.service.js';
import type { OperationLogService } from '../../../system/operation-log.service.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { ProductPriceService } from '../product-price.service.js';
import { ProductUpdateService } from '../product-update.service.js';
import { buildProductWriteRow } from '../product-write.js';

const operator: AuthUser = { id: 1n, username: '测试员', name: '测试员', tokenVersion: 0 };

type DetailFixture = {
  id: bigint;
  code: string;
  name: string;
  nameNorm: string;
  aliases: string | null;
  categoryId: bigint | null;
  category: { name: string } | null;
  brandId: bigint | null;
  brand: { name: string } | null;
  spec: string | null;
  specNorm: string | null;
  unitId: bigint;
  unit: { name: string } | null;
  salePrice: Prisma.Decimal;
  purchasePrice: Prisma.Decimal | null;
  minStock: Prisma.Decimal | null;
  maxStock: Prisma.Decimal | null;
  status: string;
  version: number;
  remark: string | null;
  creatorId: bigint;
  searchText: string;
  dupKey: string;
  createdAt: Date;
  updatedAt: Date;
  inventory: { qty: Prisma.Decimal } | null;
  inventoryRecords: Array<{ changeQty: Prisma.Decimal }>;
};

const detail = (over: Partial<DetailFixture> = {}): DetailFixture => ({
  id: 42n,
  code: 'T2001',
  name: '得力 A4 复印纸',
  nameNorm: '得力a4复印纸',
  aliases: null,
  categoryId: null,
  category: null,
  brandId: null,
  brand: null,
  spec: null,
  specNorm: null,
  unitId: 1n,
  unit: { name: '箱' },
  salePrice: new Prisma.Decimal('19.90'),
  purchasePrice: new Prisma.Decimal('12.00'),
  minStock: null,
  maxStock: null,
  status: PRODUCT_STATUS.ENABLED,
  version: 4,
  remark: null,
  creatorId: 1n,
  searchText: '得力 a4 复印纸 t2001',
  dupKey: '得力a4复印纸\u0001\u0001',
  createdAt: new Date('2026-11-04T02:00:00.000Z'),
  updatedAt: new Date('2026-11-04T02:00:00.000Z'),
  inventory: null,
  inventoryRecords: [],
  ...over,
});

const detailSqlRow = (r: DetailFixture) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  aliases: r.aliases,
  categoryId: r.categoryId,
  categoryName: r.category?.name ?? null,
  brandId: r.brandId,
  brandName: r.brand?.name ?? null,
  spec: r.spec,
  unitId: r.unitId,
  unitName: r.unit?.name ?? null,
  salePrice: r.salePrice.toString(),
  minStock: r.minStock?.toString() ?? null,
  maxStock: r.maxStock?.toString() ?? null,
  status: r.status,
  version: r.version,
  remark: r.remark,
  purchasePrice: r.purchasePrice?.toString() ?? null,
  createdAt: r.createdAt,
  stockQty: r.inventory?.qty?.toString() ?? null,
  initialQty: r.inventoryRecords[0]?.changeQty?.toString() ?? null,
});

const beforeRow = () => ({
  code: 'T2001',
  name: '得力 A4 复印纸',
  salePrice: new Prisma.Decimal('19.90'),
  purchasePrice: new Prisma.Decimal('12.00') as Prisma.Decimal | null,
  status: PRODUCT_STATUS.ENABLED,
  unitId: 1n,
  brandId: null as bigint | null,
  spec: null as string | null,
  specNorm: null as string | null,
  aliases: null as string | null,
  categoryId: null as bigint | null,
  minStock: null as Prisma.Decimal | null,
  maxStock: null as Prisma.Decimal | null,
  remark: null as string | null,
  version: 3,
  brand: null as { name: string } | null,
});

const updateDto = (over: Partial<ProductUpdateDto> = {}): ProductUpdateDto =>
  ({
    id: '42',
    code: 'T2001',
    name: '得力 A4 复印纸',
    unitId: '1',
    salePrice: '19.90',
    version: 3,
    ...over,
  }) as ProductUpdateDto;

const priceDto = (over: Partial<ProductUpdatePriceDto> = {}): ProductUpdatePriceDto =>
  ({ id: '42', ...over }) as ProductUpdatePriceDto;

interface Spy {
  priceRows: Array<Record<string, unknown>>;
  logs: Array<Record<string, unknown>>;
  wrote?: Record<string, unknown>;
  casCalls: number;
  lockCalls: bigint[];
  recordQueries: number;
  updateQueries: number;
}

interface UpdateOpts {
  before?: Record<string, unknown> | null;
  casEmpty?: boolean;
  stillExists?: boolean;
  qty?: string;
  records?: number;
  refs?: number;
}

const buildUpdate = (opts: UpdateOpts = {}) => {
  const spy: Spy = {
    priceRows: [],
    logs: [],
    casCalls: 0,
    lockCalls: [],
    recordQueries: 0,
    updateQueries: 0,
  };
  const before = opts.before === undefined ? beforeRow() : opts.before;
  const rawSql: string[] = [];

  const tx = {
    $executeRaw: async () => 0,

    $queryRaw: async (q: unknown) => {
      const strings = Array.isArray(q)
        ? (q as string[])
        : ((q as { strings?: string[] })?.strings ?? []);
      const sql = strings.join('?');
      rawSql.push(sql);
      if (sql.includes('FROM products p')) return [detailSqlRow(detail())];
      if (sql.includes('sales_order_items')) {
        return opts.refs ? [{ productId: 42n, count: opts.refs }] : [];
      }
      if (sql.includes('FROM units')) {
        const values = Array.isArray(q) ? (q as unknown[]) : ((q as { values?: unknown[] })?.values ?? []);
        const unitId = values.find((v) => typeof v === 'bigint');
        return [{ name: unitId === 1n ? '箱' : '个', status: UNIT_STATUS.ENABLED }];
      }
      return [{ name: '个', status: UNIT_STATUS.ENABLED }];
    },
    unit: { findUnique: async () => ({ name: '箱', status: UNIT_STATUS.ENABLED }) },
    inventoryRecord: {
      count: async () => {
        spy.recordQueries += 1;
        return opts.records ?? 0;
      },
    },
    salesOrderItem: {
      groupBy: async () =>
        opts.refs ? [{ productId: 42n, _count: { _all: opts.refs } }] : [],
    },
    saleReturnItem: { groupBy: async () => [] },
    product: {
      updateManyAndReturn: async (args: { data: Record<string, unknown> }) => {
        spy.casCalls += 1;
        spy.wrote = args.data;
        return opts.casEmpty ? [] : [detail()];
      },
      findUnique: async (args: { include?: unknown; select?: Record<string, unknown> }) => {
        if (args.include) return detail();
        if (opts.stillExists === false) return null;

        if (args.select && Object.keys(args.select).length === 1) {
          if ('id' in args.select) return { id: 42n };
          if ('version' in args.select) return { version: 3 };
        }
        return before;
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
    product: { findUnique: tx.product.findUnique },
    unit: { findUnique: async () => ({ id: 1n, name: '箱', status: UNIT_STATUS.ENABLED }) },
    $transaction: async (cb: (txArg: unknown) => Promise<unknown>) => cb(tx),
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
  } as unknown as PrismaService;

  const inventory = {
    findLockedStockQty: async (txArg: unknown, productId: bigint) => {

      assert.equal(txArg, tx);
      spy.lockCalls.push(productId);
      return opts.qty ?? null;
    },
  } as unknown as InventoryService;

  const opLog = {
    log: async (args: Record<string, unknown>) => {
      spy.logs.push(args);
    },
  } as unknown as OperationLogService;

  const svc = new ProductUpdateService(prisma, inventory, opLog);
  return { svc, spy, rawSql };
};

interface PriceOpts {
  locked?: Array<{ sale_price: string; purchase_price: string | null }>;
}

const buildPrice = (opts: PriceOpts = {}) => {
  const spy: Spy = {
    priceRows: [],
    logs: [],
    casCalls: 0,
    lockCalls: [],
    recordQueries: 0,
    updateQueries: 0,
  };
  const locked = opts.locked ?? [{ sale_price: '19.90', purchase_price: '12.00' }];

  const tx = {
    $executeRaw: async () => 0,

    $queryRaw: async (q: unknown) => {
      const strings = Array.isArray(q)
        ? (q as string[])
        : ((q as { strings?: string[] })?.strings ?? []);
      if (strings.join('?').includes('FROM products p')) {
        return [
          detailSqlRow(
            detail({ salePrice: new Prisma.Decimal(String(spy.wrote?.salePrice ?? '19.90')) }),
          ),
        ];
      }
      return locked;
    },
    product: {
      update: async (args: { data: Record<string, unknown> }) => {
        spy.updateQueries += 1;
        spy.wrote = args.data;
        return { id: 42n };
      },

      findUnique: async (args: { include?: unknown }) =>
        args.include
          ? detail({ salePrice: new Prisma.Decimal(String(spy.wrote?.salePrice ?? '19.90')) })
          : null,
    },
    productPriceHistory: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        spy.priceRows.push(...data);
        return { count: data.length };
      },
    },
  };

  const prisma = {
    product: { findUnique: async () => null },
    unit: { findUnique: async () => null },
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

describe('ProductUpdateService.update · 价格历史', () => {
  it('省略 purchasePrice（=不改）：只记真的变了的售价，不再伪造「进货价 12.00 → 空」', async () => {
    const { svc, spy } = buildUpdate();
    await svc.update(updateDto({ salePrice: '21.00' }), operator);

    assert.deepEqual(spy.priceRows, [
      { productId: 42n, target: 'sale', fromPrice: '19.90', toPrice: '21.00', username: '测试员' },
    ]);

    assert.equal(spy.wrote?.purchasePrice, undefined);
  });

  it('显式 null（=清空）是真变更：写库为 null，历史落一条 to=null', async () => {
    const { svc, spy } = buildUpdate();
    await svc.update(updateDto({ purchasePrice: null }), operator);

    assert.equal(spy.wrote?.purchasePrice, null);
    assert.deepEqual(spy.priceRows, [
      { productId: 42n, target: 'purchase', fromPrice: '12.00', toPrice: null, username: '测试员' },
    ]);
  });

  it('改名且不动价：历史一行都不落', async () => {
    const { svc, spy } = buildUpdate();
    await svc.update(updateDto({ name: '得力 A4 复印纸 80g' }), operator);
    assert.deepEqual(spy.priceRows, []);
  });
});

describe('ProductUpdateService.update · 真差量 & 假价格历史回归（2026-11-07）', () => {

  it('只改名、未提交 salePrice 且售价带尾零（19.90）：不落任何价格历史，也不写 salePrice', async () => {
    const { svc, spy } = buildUpdate();
    await svc.update(

      updateDto({ name: '得力 A4 复印纸 80g', salePrice: undefined, code: undefined, unitId: undefined }),
      operator,
      );

    assert.deepEqual(spy.priceRows, []);
    assert.equal(spy.wrote?.salePrice, undefined);
    assert.equal(spy.wrote?.name, '得力 A4 复印纸 80g');
    assert.equal(spy.casCalls, 1);
  });

  it('未提交 salePrice 且别的字段也没变（真 no-op）：不写库、不涨版本、不记审计', async () => {
    const base = buildProductWriteRow({
      code: 'T2001',
      name: '得力 A4 复印纸',
      aliases: [],
      spec: null,
      categoryId: null,
      brandId: null,
      unitId: '1',
      salePrice: '19.90',
      minStock: null,
      maxStock: null,
      status: PRODUCT_STATUS.ENABLED,
      remark: null,
    });
    const { svc, spy } = buildUpdate({
      before: { ...beforeRow(), searchText: base.searchText, dupKey: base.dupKey, nameNorm: base.nameNorm },
    });

    await svc.update(updateDto(), operator);

    assert.equal(spy.casCalls, 0);
    assert.deepEqual(spy.priceRows, []);
    assert.deepEqual(spy.logs, []);
  });

  it('只有派生列差异：走正常更新补齐，版本递增，审计不展示派生列', async () => {
    const base = buildProductWriteRow({
      code: 'T2001',
      name: '得力 A4 复印纸',
      aliases: [],
      spec: null,
      categoryId: null,
      brandId: null,
      unitId: '1',
      salePrice: '19.90',
      minStock: null,
      maxStock: null,
      status: PRODUCT_STATUS.ENABLED,
      remark: null,
    });
    const { svc, spy } = buildUpdate({
      before: {
        ...beforeRow(),
        searchText: 'stale-search',
        dupKey: 'stale-dup',
        nameNorm: 'stale-name',
        specNorm: 'stale-spec',
      },
    });

    await svc.update(updateDto(), operator);

    assert.equal(spy.casCalls, 1);
    assert.equal(spy.wrote?.searchText, base.searchText);
    assert.equal(spy.wrote?.dupKey, base.dupKey);
    assert.equal(spy.wrote?.nameNorm, base.nameNorm);
    assert.equal(spy.wrote?.specNorm, base.specNorm);
    assert.deepEqual(spy.wrote?.version, { increment: 1 });
    const log = spy.logs.at(-1) as { detail?: { changed?: unknown; derivedRebuild?: unknown } };
    assert.deepEqual(log.detail?.changed, []);
    assert.equal(log.detail?.derivedRebuild, true);
  });

  it('业务字段 + 派生列同时变：不出现 derivedRebuild（业务 diff 已解释这次写）', async () => {
    const { svc, spy } = buildUpdate({
      before: {
        ...beforeRow(),
        searchText: 'stale-search',
        dupKey: 'stale-dup',
        nameNorm: 'stale-name',
        specNorm: 'stale-spec',
      },
    });

    await svc.update(updateDto({ name: '得力 A4 复印纸 80g' }), operator);

    const log = spy.logs.at(-1) as { detail?: { changed?: unknown; derivedRebuild?: unknown } };
    assert.deepEqual(log.detail?.changed, ['name']);
    assert.equal('derivedRebuild' in (log.detail ?? {}), false);
  });

  it('真 no-op 但令牌陈旧 → 仍报 VERSION_CONFLICT（P2-1：空改动不绕过乐观锁）', async () => {
    const base = buildProductWriteRow({
      code: 'T2001',
      name: '得力 A4 复印纸',
      aliases: [],
      spec: null,
      categoryId: null,
      brandId: null,
      unitId: '1',
      salePrice: '19.90',
      minStock: null,
      maxStock: null,
      status: PRODUCT_STATUS.ENABLED,
      remark: null,
    });
    const { svc, spy } = buildUpdate({
      before: { ...beforeRow(), searchText: base.searchText, dupKey: base.dupKey, nameNorm: base.nameNorm },
    });
    await assert.rejects(
      () => svc.update(updateDto({ version: 2 }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.VERSION_CONFLICT,
    );
    assert.equal(spy.casCalls, 0);
  });
});

describe('ProductUpdateService.update · 换单位的库存门槛', () => {
  it('有库存：拒（PRODUCT_HAS_STOCK），锁在事务内拿，且一行都不写', async () => {
    const { svc, spy } = buildUpdate({ qty: '5.00' });
    await assert.rejects(
      () => svc.update(updateDto({ unitId: '2' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.HAS_STOCK,
    );
    assert.deepEqual(spy.lockCalls, [42n]);
    assert.equal(spy.casCalls, 0);
  });

  it('库存为 0 但有流水：同样拒（HAS_RECORDS）', async () => {
    const { svc, spy } = buildUpdate({ qty: '0', records: 2 });
    await assert.rejects(
      () => svc.update(updateDto({ unitId: '2' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.HAS_RECORDS,
    );
    assert.equal(spy.recordQueries, 1);
    assert.equal(spy.casCalls, 0);
  });

  it('零库存且无流水：放行，且先拿库存行锁再写', async () => {
    const { svc, spy } = buildUpdate({ qty: '0', records: 0 });
    await svc.update(updateDto({ unitId: '2' }), operator);

    assert.deepEqual(spy.lockCalls, [42n]);
    assert.equal(spy.wrote?.unitId, 2n);
    assert.equal(spy.casCalls, 1);
    const log = spy.logs.at(-1) as {
      detail?: { unitChange?: { from?: string; to?: string; pricesRetained?: boolean } };
    };
    assert.deepEqual(log.detail?.unitChange, { from: '箱', to: '个', pricesRetained: true });
  });

  it('换单位时对 products 行加 FOR UPDATE（关掉并发新增单据明细的窗口）', async () => {
    const { svc, rawSql } = buildUpdate({ qty: '0', records: 0 });
    await svc.update(updateDto({ unitId: '2' }), operator);
    assert.ok(
      rawSql.some((s) => s.includes('products') && /FOR\s+UPDATE/i.test(s)),
      '改单位必须在事务内对 products 行加 FOR UPDATE',
    );
  });

  it('新旧单位行都加 FOR SHARE（旧单位名快照定格，不被并发改名穿透）', async () => {
    const { svc, rawSql } = buildUpdate({ qty: '0', records: 0 });
    await svc.update(updateDto({ unitId: '2' }), operator);
    const unitShares = rawSql.filter((s) => s.includes('FROM units') && /FOR\s+SHARE/i.test(s));
    assert.equal(unitShares.length, 2, `新旧单位各一把 FOR SHARE，实际 ${unitShares.length}`);
  });

  it('不换单位：不发 products FOR UPDATE', async () => {
    const { svc, rawSql } = buildUpdate({ qty: '0' });
    await svc.update(updateDto({ name: '换个名字' }), operator);
    assert.ok(!rawSql.some((s) => /FOR\s+UPDATE/i.test(s)));
  });

  it('零库存无流水但被草稿/未完成单据明细引用：拒（PRODUCT_IN_USE）', async () => {
    const { svc, spy } = buildUpdate({ qty: '0', records: 0, refs: 1 });
    await assert.rejects(
      () => svc.update(updateDto({ unitId: '2' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.IN_USE,
    );
    assert.deepEqual(spy.lockCalls, [42n]);
    assert.equal(spy.casCalls, 0);
  });

  it('不换单位：不做库存检查（普通改名不该为它付一次锁 + 一次 count）', async () => {
    const { svc, spy } = buildUpdate({ qty: '5.00' });
    await svc.update(updateDto({ name: '换个名字' }), operator);
    assert.deepEqual(spy.lockCalls, []);
    assert.equal(spy.recordQueries, 0);
  });

  it('令牌已陈旧（version 不一致）：跳过重型检查，由 CAS 报版本冲突而不是「库存挡住了」', async () => {
    const { svc, spy } = buildUpdate({ qty: '5.00', casEmpty: true });
    await assert.rejects(
      () => svc.update(updateDto({ unitId: '2', version: 2 }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.VERSION_CONFLICT,
    );
    assert.deepEqual(spy.lockCalls, []);
    assert.equal(spy.recordQueries, 0);
  });

  it('CAS 落空且行已被删：报 NOT_FOUND', async () => {
    const { svc } = buildUpdate({ casEmpty: true, stillExists: false });
    await assert.rejects(
      () => svc.update(updateDto(), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.NOT_FOUND,
    );
  });
});

describe('ProductUpdateService.update · 编辑的保留段语义', () => {
  it('原码就是系统自动号（P1001）且没改：放行，CAS 照常命中', async () => {
    const { svc, spy } = buildUpdate({ before: { ...beforeRow(), code: 'P1001' } });
    await svc.update(updateDto({ code: 'P1001', name: '改名但不动码' }), operator);

    assert.equal(spy.wrote?.code, undefined);
    assert.equal(spy.wrote?.name, '改名但不动码');
    assert.equal(spy.casCalls, 1);
  });

  it('把编码改成另一个系统自动号（P1002）：拒（VALIDATION_FAILED），一行都不写', async () => {
    const { svc, spy } = buildUpdate({ before: { ...beforeRow(), code: 'P1001' } });
    await assert.rejects(
      () => svc.update(updateDto({ code: 'P1002' }), operator),
      (e: unknown) =>
        bizCodeOf(e) === ERR.VALIDATION.FAILED &&
        (e as { bizMessage?: string }).bizMessage === AUTO_CODE_RESERVED_MESSAGE,
    );

    assert.equal(spy.casCalls, 0);
    assert.deepEqual(spy.priceRows, []);
  });

  it('改成手填码（H9001）或把系统码改成手填码：都放行', async () => {
    const keep = buildUpdate({ before: { ...beforeRow(), code: 'P1001' } });
    await keep.svc.update(updateDto({ code: 'H9001' }), operator);
    assert.equal(keep.spy.wrote?.code, 'H9001');
    assert.equal(keep.spy.casCalls, 1);
  });

  it('把编码改成非法字符或含空格：拒（PRODUCT_CODE_INVALID），不写库', async () => {
    const { svc, spy } = buildUpdate({ before: { ...beforeRow(), code: 'P1001' } });
    await assert.rejects(
      () => svc.update(updateDto({ code: 'A B' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.PRODUCT.CODE_INVALID,
    );
    assert.equal(spy.casCalls, 0);
  });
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

  it('行内改价拒绝负售价与负进货价', async () => {
    const { svc, spy } = buildPrice();
    await assert.rejects(
      () => svc.updatePrice(priceDto({ salePrice: '-1', expectedSalePrice: '19.90' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.VALIDATION.FAILED,
    );
    await assert.rejects(
      () => svc.updatePrice(priceDto({ purchasePrice: '-0.01', expectedPurchasePrice: '10.00' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.VALIDATION.FAILED,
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
      before: { salePrice: '19.90', purchasePrice: '12.00' },
      after: { salePrice: '21.00', purchasePrice: '12.00' },
    });
  });

  it('并发下 from 是锁内读到的值（锁外读到 10、锁内已是 12 时记 12→15）', async () => {
    const { svc, spy } = buildPrice({ locked: [{ sale_price: '12.00', purchase_price: null }] });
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

  it('expectedSalePrice 相符（18.00 vs 18 数值相等）：放行', async () => {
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

  it('缺 expectedSalePrice → VALIDATION_FAILED', async () => {
    const { svc } = buildPrice();
    await assert.rejects(
      () => svc.updatePrice(priceDto({ salePrice: '21' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.VALIDATION.FAILED,
    );
  });

  it('缺 expectedPurchasePrice → VALIDATION_FAILED', async () => {
    const { svc } = buildPrice();
    await assert.rejects(
      () => svc.updatePrice(priceDto({ purchasePrice: '21' }), operator),
      (e: unknown) => bizCodeOf(e) === ERR.VALIDATION.FAILED,
    );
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
  });

  it('本来就是「未设置」再清空：视为无变更（不写库、不落历史）', async () => {
    const { svc, spy } = buildPrice({ locked: [{ sale_price: '19.90', purchase_price: null }] });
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
    const { svc, spy } = buildPrice({ locked: [{ sale_price: '19.90', purchase_price: null }] });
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

describe('ProductUpdateService.update · 库存区间（库内上限 + 单边入参合并后判定）', () => {
  it('只提交下限且合并后越界：VALIDATION_FAILED 带 maxStock 字段定位，一行都不写', async () => {
    const { svc, spy } = buildUpdate({
      before: { ...beforeRow(), maxStock: new Prisma.Decimal('5') },
    });
    await assert.rejects(
      () => svc.update(updateDto({ minStock: '10', code: undefined, unitId: undefined }), operator),
      (e: unknown) => {
        const err = e as { bizCode?: string; bizMessage?: string; bizDetails?: unknown };
        assert.equal(err.bizCode, ERR.VALIDATION.FAILED);
        assert.equal(err.bizMessage, STOCK_RANGE_MESSAGE_TEXT);
        assert.deepEqual(err.bizDetails, [{ field: 'maxStock', message: STOCK_RANGE_MESSAGE_TEXT }]);
        return true;
      },
    );
    assert.equal(spy.casCalls, 0);
    assert.deepEqual(spy.priceRows, []);
    assert.deepEqual(spy.logs, []);
  });

  it('库内上限为空时单边下限不构成越界（放行）', async () => {
    const { svc, spy } = buildUpdate();
    await svc.update(updateDto({ minStock: '10', code: undefined, unitId: undefined }), operator);
    assert.equal(spy.casCalls, 1);
    assert.equal(spy.wrote?.minStock, '10.00');
  });
});
