import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, PRODUCT_STATUS, UNIT_STATUS } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import type { Prisma as PrismaNs } from '../../../../generated/prisma-client/client.js';
import type { JwtUserPayload } from '../../../auth/auth.decorators.js';
import type { InventoryService } from '../../../inventory/stock/inventory.service.js';
import {
  ProductInsertService,
  dupConflictError,
  type InsertProductInput,
} from '../write/product-insert.service.js';

interface Captured {
  created?: Record<string, unknown>;
  prices?: Array<Record<string, unknown>>;
  stocked?: { productId: number; qty: string };

  locks?: string[];
}

const uniqueError = (target: string): Prisma.PrismaClientKnownRequestError =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: [target] },
  });

const adapterUniqueError = (index: string): Prisma.PrismaClientKnownRequestError =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: {
      driverAdapterError: {
        name: 'DriverAdapterError',
        cause: {
          originalCode: '23505',
          kind: 'UniqueConstraintViolation',
          constraint: { index },
          table: 'products',
        },
      },
      modelName: 'Product',
    },
  });

const txStub = (
  captured: Captured,
  opts: {
    id?: bigint;
    conflict?: Record<string, unknown>;
    throwOnCreate?: Error;

    unit?: { name: string; status: string } | null;
  } = {},
): PrismaNs.TransactionClient =>
  ({
    $queryRaw: async (sql: Prisma.Sql) => {
      const text = (sql.strings as readonly string[]).join('?');
      captured.locks = [...(captured.locks ?? []), text];
      if (text.includes('FROM units')) {
        if (opts.unit === null) return [];
        return [opts.unit ?? { name: '台', status: 'enabled' }];
      }
      if (text.includes('FROM brands')) return [{ name: 'Chint', status: 'enabled' }];
      return [];
    },
    product: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (opts.throwOnCreate) throw opts.throwOnCreate;
        captured.created = data;

        return {
          id: opts.id ?? 42n,
          code: String(data.code),
          name: String(data.name),
          spec: (data.spec ?? null) as string | null,
          aliases: (data.aliases ?? null) as string | null,
          categoryId: (data.categoryId ?? null) as bigint | null,
          brandId: (data.brandId ?? null) as bigint | null,
          unitId: data.unitId as bigint,
          minStock: (data.minStock ?? null) as PrismaNs.Decimal | null,
          maxStock: (data.maxStock ?? null) as PrismaNs.Decimal | null,
          salePrice: data.salePrice as PrismaNs.Decimal,
          status: String(data.status),
          remark: (data.remark ?? null) as string | null,
        };
      },
      findUnique: async () => opts.conflict ?? null,
    },
    productPriceHistory: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        captured.prices = data;
        return { count: data.length };
      },
    },
  }) as unknown as PrismaNs.TransactionClient;

const inventoryStub = (captured: Captured): InventoryService =>
  ({
    initStock: async (_tx: unknown, args: { productId: number; qty: string }) => {
      captured.stocked = { productId: args.productId, qty: args.qty };
    },
  }) as unknown as InventoryService;

const operator = (): JwtUserPayload => ({
  sub: '1',
  username: '测试员',
  name: '测试员',
  tokenVersion: 0,
});

const input = (over: Partial<InsertProductInput> = {}): InsertProductInput => ({

  code: 'T1009',
  name: '农夫山泉 550ml',
  aliases: ['农夫'],
  spec: '550ml',
  categoryId: null,
  brandId: null,
  unitId: 1n,
  salePrice: '2.00',
  purchasePrice: undefined,
  minStock: null,
  maxStock: null,
  status: PRODUCT_STATUS.ENABLED,
  remark: null,
  initialQty: null,
  creatorId: 1n,
  ...over,
});

describe('ProductInsertService.insert（建档命令）', () => {
  it('写库数据带唯一性键（名称+规格+品牌规范化拼接）与搜索字段', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await service.insert(txStub(captured), input(), {}, operator());

    assert.equal(captured.created?.dupKey, '农夫山泉550ml\u0001550ml\u0001');
    assert.equal(typeof captured.created?.searchText, 'string');
    assert.equal(captured.created?.code, 'T1009');
  });

  it('未传进货价（undefined）：写库不带该键，价格历史只有售价一行', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await service.insert(txStub(captured), input({ purchasePrice: undefined }), {}, operator());
    assert.equal('purchasePrice' in (captured.created ?? {}), false);
    assert.deepEqual(
      captured.prices?.map((p) => p.target),
      ['sale'],
    );
  });

  it('进货价：写库与价格历史吃同一份值（canonical 化后一致）', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await service.insert(txStub(captured), input({ purchasePrice: '8' }), {}, operator());
    assert.equal(captured.created?.purchasePrice, '8.00');
    assert.deepEqual(
      captured.prices?.map((p) => p.target),
      ['sale', 'purchase'],
    );
    assert.equal(captured.prices?.[1].toPrice, '8.00');
  });

  it('期初库存 > 0：走库存服务的 initStock（建档专用快路径）', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await service.insert(txStub(captured, { id: 77n }), input({ initialQty: '3' }), {}, operator());
    assert.deepEqual(captured.stocked, { productId: 77, qty: '3' });
  });

  it('期初库存为 0：不碰库存表（0 期初等于没有期初）', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await service.insert(txStub(captured), input({ initialQty: '0.00' }), {}, operator());
    assert.equal(captured.stocked, undefined);
  });

  it('期初库存为负：写库之前就拒（静默忽略会留下「审计 -5、库存 0」的脏账）', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await assert.rejects(
      () => service.insert(txStub(captured), input({ initialQty: '-1' }), {}, operator()),
      (e: unknown) => {
        assert.equal((e as { bizCode?: string }).bizCode, ERR.VALIDATION.FAILED);
        return true;
      },
    );
    assert.equal(captured.created, undefined, '必须在加锁/写库之前拒绝');
    assert.equal(captured.stocked, undefined);
  });

  it('撞 dup_key 唯一索引：命令抛 NAME_DUPLICATED 并把 dupKey 带出去（事务已 aborted，命令内不许再查库）', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await assert.rejects(
      () => service.insert(txStub(captured, { throwOnCreate: uniqueError('products_dup_key_key') }), input(), {}, operator()),
      (e: unknown) => {
        const err = e as {
          bizCode?: string;
          bizDetails?: { dupKey?: string; uniqueField?: string };
        };
        assert.equal(err.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
        assert.equal(err.bizDetails?.uniqueField, 'dup_key');
        assert.equal(err.bizDetails?.dupKey, '农夫山泉550ml\u0001550ml\u0001');
        return true;
      },
    );
    assert.equal(captured.created, undefined);
  });

  it('Prisma 7 driver adapter 形态（meta 无 target）：仍按约束名分到 dup_key，不回落成通用 CODE_EXISTS', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await assert.rejects(
      () =>
        service.insert(
          txStub(captured, { throwOnCreate: adapterUniqueError('products_dup_key_key') }),
          input(),
          {},
          operator(),
        ),
      (e: unknown) => {
        const err = e as { bizCode?: string; bizDetails?: { dupKey?: string } };
        assert.equal(err.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
        assert.equal(err.bizDetails?.dupKey, '农夫山泉550ml\u0001550ml\u0001');
        return true;
      },
    );
  });

  it('撞编码唯一索引：报 CODE_EXISTS（与 dup_key 分开，别把编码冲突说成重名）', async () => {
    const service = new ProductInsertService(inventoryStub({}));
    await assert.rejects(
      () =>
        service.insert(
          txStub({}, { throwOnCreate: uniqueError('products_code_key') }),
          input(),
          {},
          operator(),
        ),
      (e: unknown) => {
        const err = e as { bizCode?: string; bizMessage?: string };
        assert.equal(err.bizCode, ERR.PRODUCT.CODE_EXISTS);
        assert.match(err.bizMessage ?? '', /T1009/);
        return true;
      },
    );
  });

  it('编码形态闸门：手填 P+数字保留段直接拒（连品牌锁都不进）', async () => {
    const service = new ProductInsertService(inventoryStub({}));
    await assert.rejects(
      () => service.insert(txStub({}), input({ code: 'P1001' }), {}, operator()),
      (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.PRODUCT.CODE_INVALID,
    );
  });

  it('codeGenerated：系统分配的就是 P+数字，跳过保留段判定', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await service.insert(txStub(captured), input({ code: 'P1001' }), { codeGenerated: true }, operator());
    assert.equal(captured.created?.code, 'P1001');
  });

  it('事务内 FOR SHARE 锁读单位：并发停用在事务提交前进不来（预检之外的窗口关在事务里）', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await service.insert(txStub(captured), input(), {}, operator());
    const unitLock = captured.locks?.find((sql) => sql.includes('FROM units')) ?? '';
    assert.match(unitLock, /FOR SHARE/);

    assert.equal(unitLock.includes('FOR KEY SHARE'), false);
  });

  it('单位已停用：报 UNIT_DISABLED，且一行都不写', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await assert.rejects(
      () =>
        service.insert(
          txStub(captured, { unit: { name: '箱', status: UNIT_STATUS.DISABLED } }),
          input(),
          {},
          operator(),
        ),
      (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.PRODUCT.UNIT_DISABLED,
    );
    assert.equal(captured.created, undefined);
  });

  it('单位不存在：UNIT_NOT_FOUND（FK 只能兜底，文案要能定位到字段）', async () => {
    const service = new ProductInsertService(inventoryStub({}));
    await assert.rejects(
      () => service.insert(txStub({}, { unit: null }), input(), {}, operator()),
      (e: unknown) => {
        const err = e as { bizCode?: string; bizMessage?: string };
        assert.equal(err.bizCode, ERR.PRODUCT.UNIT_NOT_FOUND);
        assert.match(err.bizMessage ?? '', /单位/);
        return true;
      },
    );
  });

  it('带品牌时锁序固定「品牌 → 单位」：同一路径同一锁序，不给死锁留口子', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub(captured));
    await service.insert(txStub(captured), input({ brandId: 5n }), {}, operator());
    const order = (captured.locks ?? []).map((sql) =>
      sql.includes('FROM brands') ? 'brand' : sql.includes('FROM units') ? 'unit' : 'other',
    );
    assert.deepEqual(order, ['brand', 'unit']);
  });
});

describe('dupConflictError（事务外补「已有的是哪条」）', () => {
  const db = (conflict: Record<string, unknown> | null) =>
    ({ product: { findUnique: async () => conflict } }) as unknown as Parameters<
      typeof dupConflictError
    >[0];

  it('带出编码/名称/规格/品牌，并给详情供前端跳转', async () => {
    const e = await dupConflictError(
      db({
        id: 9n,
        code: 'P1001',
        name: '农夫山泉 550ml',
        spec: '550ml',
        status: PRODUCT_STATUS.ENABLED,
        brand: { name: '农夫' },
      }),
      'k',
    );
    assert.match(e.bizMessage, /编码 P1001/);
    assert.match(e.bizMessage, /农夫山泉 550ml \/ 550ml \/ 农夫/);
    assert.deepEqual(e.bizDetails, {
      id: 9,
      code: 'P1001',
      name: '农夫山泉 550ml',
      spec: '550ml',
      brandName: '农夫',
      status: PRODUCT_STATUS.ENABLED,

      uniqueField: 'dup_key',
    });
  });

  it('占用者是停用商品：提示去启用它（停用也占名）', async () => {
    const e = await dupConflictError(
      db({
        id: 9n,
        code: 'P1001',
        name: '螺丝',
        spec: null,
        status: PRODUCT_STATUS.DISABLED,
        brand: null,
      }),
      'k',
    );
    assert.match(e.bizMessage, /已停用/);
    assert.match(e.bizMessage, /先启用/);
  });

  it('查不到（并发删除）→ 退回通用文案，不抛第二次错', async () => {
    const e = await dupConflictError(db(null), 'k');
    assert.equal(e.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
    assert.match(e.bizMessage, /已存在同名同规格/);
  });
});
