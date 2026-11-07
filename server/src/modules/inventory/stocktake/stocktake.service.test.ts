import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { StocktakeService } from './stocktake.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec } from '../../../common/utils/money.js';



type Capture = { sql: string; values: unknown[] };


function tagged(handler: (sql: string, values: unknown[]) => unknown) {
  return (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.reduce((acc, s, i) => acc + s + (i < values.length ? '?' : ''), '');
    return Promise.resolve(handler(sql, values));
  };
}

interface FakeOptions {
  status?: string;
  items?: Array<{ id: bigint; productId: bigint; actualQty: ReturnType<typeof dec> | null }>;
  lockedQty?: Record<string, string>;
  ownedIds?: bigint[];
}

interface BatchInput {
  productId: number;
  changeQty: { toString(): string };
  bizType: string;
  bizId?: number | null;
}

function makeFakes(opts: FakeOptions = {}) {
  const queries: Capture[] = [];
  const executes: Capture[] = [];
  const updates: Capture[] = [];
  const batchCalls: Array<ReadonlyArray<BatchInput>> = [];
  const lockCalls: number[][] = [];

  const tx = {
    $queryRaw: tagged((sql, values) => {
      queries.push({ sql, values });
      if (sql.includes('FROM stocktakings')) {
        return [{ id: 1n, status: opts.status ?? 'draft', orderNo: 'PD20261027001' }];
      }
      if (sql.includes('FROM stocktaking_items')) {
        return (opts.ownedIds ?? []).map((id) => ({ id }));
      }
      return [];
    }),
    $executeRaw: tagged((sql, values) => {
      executes.push({ sql, values });
      return 1;
    }),
    stocktakingItem: {
      findMany: async () => opts.items ?? [],
    },
    stocktaking: {
      findUnique: async () => ({ status: opts.status ?? 'draft' }),
      update: async (args: unknown) => {
        updates.push({ sql: 'stocktaking.update', values: [args] });
        return {};
      },
    },
  };

  const prisma = {
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };

  const inventory = {
    lockStockRows: async (_tx: unknown, productIds: ReadonlyArray<number>) => {
      lockCalls.push([...productIds]);
      const map = new Map<string, string>();
      for (const id of productIds) {
        const key = String(id);
        if (opts.lockedQty && key in opts.lockedQty) map.set(key, opts.lockedQty[key]);
      }
      return map;
    },
    changeStockBatch: async (_tx: unknown, inputs: ReadonlyArray<never>) => {
      batchCalls.push(inputs as never);
    },
    changeStock: async () => {
      throw new Error('confirm 不应再逐行调用 changeStock');
    },
  };

  const opLog = { log: async () => undefined };

  const service = new StocktakeService(
    prisma as never,
    inventory as never,
    opLog as never,
  );
  return { service, queries, executes, updates, batchCalls, lockCalls };
}

const operator = { sub: '7', username: 'admin', name: '管理员' } as never;

describe('StocktakeService.saveActual（批量接线）', () => {
  it('明细不属于本单 → 报字段级错误且不落库', async () => {
    const { service, executes } = makeFakes({ ownedIds: [11n] });
    await assert.rejects(
      service.saveActual({ id: 1, items: [{ itemId: 11, actualQty: '5' }, { itemId: 99, actualQty: '6' }] }, operator, '127.0.0.1'),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.VALIDATION.FAILED);
        assert.match(String(e.bizMessage), /99/);
        return true;
      },
    );
    assert.equal(executes.length, 0, '归属校验失败后不能再发批量 UPDATE');
  });

  it('全部明细归属本单 → 一条 UPDATE ... FROM (VALUES) 写完，不逐行发语句', async () => {
    const { service, executes } = makeFakes({ ownedIds: [11n, 12n] });
    await service.saveActual(
      { id: 1, items: [{ itemId: 11, actualQty: '5' }, { itemId: 12, actualQty: '0' }] },
      operator,
      '127.0.0.1',
    );
    assert.equal(executes.length, 1, '必须是单条批量语句');
    assert.match(executes[0]!.sql, /UPDATE stocktaking_items AS s/);
    assert.match(executes[0]!.sql, /FROM \(VALUES/);
    assert.match(executes[0]!.sql, /s\.stocktake_id = \?/, '批量写回仍要带盘点单条件');
  });

  it('非 draft → 不可编辑', async () => {
    const { service } = makeFakes({ status: 'confirmed', ownedIds: [11n] });
    await assert.rejects(
      service.saveActual({ id: 1, items: [{ itemId: 11, actualQty: '5' }] }, operator, ''),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.ORDER.NOT_EDITABLE,
    );
  });
});

describe('StocktakeService.confirm（批量接线）', () => {
  it('只对有实盘数的行算差异；差异 0 不进 batch 但仍回写 book/diff', async () => {
    const { service, executes, batchCalls, updates } = makeFakes({
      items: [
        { id: 11n, productId: 101n, actualQty: dec('10') },
        { id: 12n, productId: 102n, actualQty: null },
        { id: 13n, productId: 103n, actualQty: dec('7.50') },
      ],
      lockedQty: { '101': '8.00', '103': '7.50' },
    });
    await service.confirm({ id: 1 }, operator, '');

    assert.equal(batchCalls.length, 1, 'changeStockBatch 只调一次');
    const batch = batchCalls[0]!;
    assert.equal(batch.length, 1, '只有 101 有差异（102 无实盘、103 差异为 0）');
    assert.equal(batch[0]!.productId, 101);
    assert.equal(batch[0]!.changeQty.toString(), '2', '差值 = 实盘 − 最新账面 = 10 − 8');
    assert.equal(batch[0]!.bizType, 'stocktake');
    assert.equal(batch[0]!.bizId, 1, 'bizId 必须是盘点单头 id（不是明细 id）');

    assert.equal(executes.length, 1, '明细回写一条批量语句');


    const joined = executes[0]!.values[0] as { values?: unknown[] };
    const bindings: unknown[] | undefined = Array.isArray(joined.values) ? joined.values : undefined;
    assert.ok(bindings, '批量值必须是一个 Sql 片段');
    assert.equal(bindings.length, 6);
    assert.deepEqual(bindings.slice(0, 3), [11n, '8.00', '2.00']);
    assert.deepEqual(bindings.slice(3, 6), [13n, '7.50', '0.00']);

    assert.equal(updates.length, 1);

    const updated = updates[0]!.values[0] as { data?: { status?: string; confirmedBy?: bigint } };
    assert.equal(updated.data?.status, 'confirmed');
    assert.equal(updated.data?.confirmedBy, 7n);
  });

  it('未建库存行的商品按账面 0 处理（不因缺行报错）', async () => {
    const { service, batchCalls } = makeFakes({
      items: [{ id: 11n, productId: 101n, actualQty: dec('3') }],
      lockedQty: {},
    });
    await service.confirm({ id: 1 }, operator, '');
    assert.equal(batchCalls[0]!.length, 1);
    assert.equal(batchCalls[0]![0]!.changeQty.toString(), '3');
  });

  it('单头不存在 / 非 draft → 拒绝且不动库存', async () => {
    for (const status of ['confirmed', 'cancelled']) {
      const { service, batchCalls } = makeFakes({
        status,
        items: [{ id: 11n, productId: 101n, actualQty: dec('3') }],
        lockedQty: { '101': '0' },
      });
      await assert.rejects(
        service.confirm({ id: 1 }, operator, ''),
        (e: unknown) => e instanceof BizException && e.bizCode === ERR.ORDER.NOT_EDITABLE,
      );
      assert.equal(batchCalls.length, 0);
    }
  });

  it('把全部「有实盘数」的商品一次性交给 lockStockRows（不逐行加锁）', async () => {
    const { service, lockCalls } = makeFakes({
      items: [
        { id: 11n, productId: 105n, actualQty: dec('1') },
        { id: 12n, productId: 101n, actualQty: dec('1') },
        { id: 13n, productId: 103n, actualQty: null },
      ],
      lockedQty: { '101': '0', '105': '0' },
    });


    await service.confirm({ id: 1 }, operator, '');
    assert.equal(lockCalls.length, 1, '必须一次锁完，不能逐行');
    assert.deepEqual([...lockCalls[0]!].sort((a, b) => a - b), [101, 105], '103 无实盘数 → 不参与加锁');
  });
});
