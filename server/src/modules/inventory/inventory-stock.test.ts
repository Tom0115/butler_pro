import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import type { Prisma } from '../../generated/prisma-client/client.js';
import {
  applyOpeningStock,
  applyStockChanges,
  changeStock,
  lockStockRow,
  purgeZeroStockRows,
  type StockChangeInput,
} from './inventory-stock.js';

type Tx = Prisma.TransactionClient;

type Call = { kind: string; sql: string; values: unknown[]; data?: unknown };

function captureTx(lockQty = '10.00', lockRows: Array<{ id: bigint; qty: string }> | null = null) {
  const calls: Call[] = [];
  const push = (kind: string, q: TemplateStringsArray, values: unknown[]) => {
    calls.push({ kind, sql: q.join('?'), values: [...values] });
  };
  const tx = {
    $executeRaw: async (q: TemplateStringsArray, ...values: unknown[]) => {
      push('ensure', q, values);
      return 0;
    },
    $queryRaw: async (q: TemplateStringsArray, ...values: unknown[]) => {
      push('lock', q, values);
      return lockRows ?? [{ id: 77n, qty: lockQty }];
    },
    inventory: {
      update: async ({ data }: { data: unknown }) => {
        calls.push({ kind: 'update', sql: '', values: [], data });
      },
      deleteMany: async () => ({ count: 3 }),
    },
    inventoryRecord: {
      create: async ({ data }: { data: unknown }) => {
        calls.push({ kind: 'record', sql: '', values: [], data });
      },
    },
  } as unknown as Tx;
  return { tx, calls };
}

describe('changeStock（单行动线原语）', () => {
  it('拒绝 0 变动且不触发任何锁或写 SQL', async () => {
    const { tx, calls } = captureTx();
    for (const zero of ['0', '0.00', '-0']) {
      await assert.rejects(
        () => changeStock(tx, { productId: 1n, changeQty: zero, bizType: INVENTORY_BIZ_TYPES.ADJUST }),
        (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
      );
    }
    assert.equal(calls.length, 0);
  });

  it('锁行 → 更新 → 流水四段有序，afterQty = before + change 且两位归一', async () => {
    const { tx, calls } = captureTx('10.00');
    const r = await changeStock(tx, { productId: 5n, changeQty: '2.5', bizType: INVENTORY_BIZ_TYPES.ADJUST });
    assert.deepEqual(r, { beforeQty: '10.00', afterQty: '12.50' });
    assert.deepEqual(
      calls.map((c) => c.kind),
      ['ensure', 'lock', 'update', 'record'],
    );
    const update = calls.find((c) => c.kind === 'update');
    assert.deepEqual((update?.data as { qty: string }).qty, '12.50');
    const record = calls.find((c) => c.kind === 'record');
    assert.deepEqual(record?.data, {
      productId: 5n,
      changeQty: '2.50',
      afterQty: '12.50',
      bizType: 'adjust',
      bizId: null,
      operatorId: null,
      remark: null,
    });
  });

  it('锁不到库存行 → SYSTEM_DATA_CONFLICT（档案行状态异常文案逐字节保留）', async () => {
    const { tx } = captureTx('10.00', []);
    await assert.rejects(
      () => changeStock(tx, { productId: 5n, changeQty: '1', bizType: INVENTORY_BIZ_TYPES.ADJUST }),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.SYSTEM.DATA_CONFLICT &&
        err.bizMessage === '库存档案行状态异常，请刷新后重试；持续出现请联系管理员',
    );
  });
});

describe('lockStockRow（物理行锁原语）', () => {
  it('UPSERT 探路 + FOR UPDATE 两段 SQL 形状逐字节保留', async () => {
    const { tx, calls } = captureTx();
    const row = await lockStockRow(tx, 9n);
    assert.deepEqual(row, { id: 77n, qty: '10.00' });
    assert.equal(calls[0]?.kind, 'ensure');
    assert.match(calls[0]?.sql ?? '', /INSERT INTO inventories[\s\S]*ON CONFLICT \(product_id\) DO NOTHING/);
    assert.equal(calls[1]?.kind, 'lock');
    assert.match(calls[1]?.sql ?? '', /SELECT id, qty::text AS qty FROM inventories WHERE product_id = \? FOR UPDATE/);
  });
});

describe('applyOpeningStock（期初入口，统一走内核路径）', () => {
  it('拒绝负数（期初库存不能为负）且不触 DB', async () => {
    const { tx, calls } = captureTx();
    await assert.rejects(
      () => applyOpeningStock(tx, { productId: 1n, qty: '-1' }),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage === '期初库存不能为负',
    );
    assert.equal(calls.length, 0);
  });

  it('0 静默跳过，不触碰 DB', async () => {
    const { tx, calls } = captureTx();
    await applyOpeningStock(tx, { productId: 1n, qty: '0.00' });
    assert.equal(calls.length, 0);
  });

  it('正数走 changeStock 同一内核路径：INIT 流水 + remark 期初', async () => {
    const { tx, calls } = captureTx('0.00');
    await applyOpeningStock(tx, { productId: 3n, qty: '25', operatorId: 8n });
    assert.deepEqual(
      calls.map((c) => c.kind),
      ['ensure', 'lock', 'update', 'record'],
    );
    const record = calls.find((c) => c.kind === 'record');
    assert.deepEqual(record?.data, {
      productId: 3n,
      changeQty: '25.00',
      afterQty: '25.00',
      bizType: 'init',
      bizId: null,
      operatorId: 8n,
      remark: '期初',
    });
  });
});

describe('applyStockChanges（批量动线，内置锁序）', () => {
  it('空行集合直接返回空数组，不触 DB', async () => {
    const { tx, calls } = captureTx();
    const r = await applyStockChanges(tx, []);
    assert.deepEqual(r, []);
    assert.equal(calls.length, 0);
  });

  it('内核强制 productId 升序执行（坑 123 收死为机制），不改入参数组顺序', async () => {
    const { tx, calls } = captureTx('10.00');
    const lines: StockChangeInput[] = [
      { productId: 7n, changeQty: '1', bizType: INVENTORY_BIZ_TYPES.SALE_OUT },
      { productId: 2n, changeQty: '2', bizType: INVENTORY_BIZ_TYPES.SALE_OUT },
      { productId: 5n, changeQty: '3', bizType: INVENTORY_BIZ_TYPES.SALE_OUT },
    ];
    const r = await applyStockChanges(tx, lines);
    assert.deepEqual(
      calls
        .filter((c) => c.kind === 'ensure')
        .map((c) => c.values[0]),
      [2n, 5n, 7n],
    );
    assert.deepEqual(
      r.map((x) => x.productId),
      [2n, 5n, 7n],
    );
    assert.deepEqual(
      lines.map((l) => l.productId),
      [7n, 2n, 5n],
    );
  });
});

describe('purgeZeroStockRows（清零行清理）', () => {
  it('仅删 qty=0 行并透传删除计数', async () => {
    const { tx } = captureTx();
    const count = await purgeZeroStockRows(tx, [1n, 2n]);
    assert.equal(count, 3);
  });
});
