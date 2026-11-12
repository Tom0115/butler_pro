import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import type { JwtUserPayload } from '../../../auth/auth.decorators.js';
import type { InventoryService } from '../../../inventory/stock/inventory.service.js';
import type { OperationLogService } from '../../../system/operation-log.service.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { ProductInsertService } from '../product-insert.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { ProductService } from '../product.service.js';

const operator: JwtUserPayload = {
  sub: '1',
  username: '测试员',
  name: '测试员',
  tokenVersion: 0,
};

type RefGroup = Array<{ productId: bigint | null; _count: { _all: number } }>;

interface LockedRow {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: string | null;
  maxStock: string | null;
  salePrice: string;
  purchasePrice: string | null;
  status: string;
  remark: string | null;
  version: number;
}

const lockedRow: LockedRow = {
  id: 42n,
  code: 'T2001',
  name: '得力 A4 复印纸',
  spec: '500 张/包',
  aliases: '得力,复印纸',
  categoryId: 7n,
  brandId: 3n,
  unitId: 1n,
  minStock: '2.00',
  maxStock: null,
  salePrice: '12.50',
  purchasePrice: '8.80',
  status: 'enabled',
  remark: null,
  version: 1,
};

interface Stub {

  exists?: boolean;

  locked?: LockedRow[];
  recordCount: number;
  qty: Prisma.Decimal | null;
  refs?: { sales?: RefGroup; purchase?: RefGroup; returns?: RefGroup };

  deleteError?: unknown;

  logError?: unknown;
}

const build = (stub: Stub) => {
  const state = {
    deleted: 0,
    purged: 0,
    logs: [] as Array<Record<string, unknown>>,

    logInTx: [] as boolean[],
    txOpts: [] as Array<Record<string, unknown> | undefined>,
    refGroupByCalls: 0,
    lockCalls: 0,
  };
  const refs = {
    sales: stub.refs?.sales ?? [],
    purchase: stub.refs?.purchase ?? [],
    returns: stub.refs?.returns ?? [],
  };
  const groupBy = (rows: RefGroup) => async () => {
    state.refGroupByCalls += 1;
    return rows;
  };
  const tx = {
    $queryRaw: async () => stub.locked ?? [lockedRow],
    product: {

      findUnique: async () => (stub.exists === false ? null : { id: 42n, version: 1 }),
      deleteMany: async (args: { where: { id: { in: bigint[] } } }) => {
        if (stub.deleteError) throw stub.deleteError;
        state.deleted += args.where.id.in.length;
        return { count: args.where.id.in.length };
      },
    },
    inventoryRecord: { count: async () => stub.recordCount },
    inventory: { findUnique: async () => (stub.qty === null ? null : { qty: stub.qty }) },

    salesOrderItem: { groupBy: groupBy(refs.sales) },
    purchaseItem: { groupBy: groupBy(refs.purchase) },
    saleReturnItem: { groupBy: groupBy(refs.returns) },
    operationLog: {
      create: async (args: { data: Record<string, unknown> }) => {
        state.logs.push(args.data);
      },
    },
  };
  const prisma = {
    product: { findUnique: async () => (stub.exists === false ? null : { id: 42n }) },
    inventoryRecord: { count: async () => stub.recordCount },
    inventory: { findUnique: async () => (stub.qty === null ? null : { qty: stub.qty }) },

    salesOrderItem: { groupBy: groupBy(refs.sales) },
    purchaseItem: { groupBy: groupBy(refs.purchase) },
    saleReturnItem: { groupBy: groupBy(refs.returns) },
    $transaction: async (
      cb: (t: unknown) => Promise<unknown>,
      opts?: Record<string, unknown>,
    ) => {
      state.txOpts.push(opts);
      return cb(tx);
    },
  } as unknown as PrismaService;
  const inventory = {

    lockStockRows: async () => {
      state.lockCalls += 1;
      return new Map<string, string>();
    },
    purgeZeroStock: async (_tx: unknown, ids: bigint[]) => {
      state.purged += ids.length;
      return ids.length;
    },
  } as unknown as InventoryService;
  const opLog = {

    log: async (entry: Record<string, unknown>, opts?: { tx?: unknown }) => {
      state.logInTx.push(opts?.tx != null);
      if (opts?.tx) {
        await (
          opts.tx as { operationLog: { create: (a: unknown) => Promise<unknown> } }
        ).operationLog.create({
          data: entry,
        });
        if (stub.logError) throw stub.logError;
        return;
      }
      state.logs.push(entry);
      if (stub.logError) throw stub.logError;
    },
  } as unknown as OperationLogService;
  const service = new ProductService(prisma, inventory, opLog, {} as ProductInsertService);
  return { service, state };
};

const expectBiz = async (fn: () => Promise<unknown>, code: string, messagePart: string) => {
  await assert.rejects(fn, (e: unknown) => {
    assert.ok(e instanceof BizException);
    assert.equal(e.bizCode, code);
    assert.match(e.bizMessage, new RegExp(messagePart));
    return true;
  });
};

describe('ProductService.delete · 引用与库存预检', () => {
  it('被销售明细引用（无库存流水）→ 拒绝，且不进入删除事务', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      refs: { sales: [{ productId: 42n, _count: { _all: 3 } }] },
    });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.IN_USE,
      '3 条单据明细引用',
    );
    assert.equal(state.deleted, 0);
    assert.equal(state.purged, 0);
    assert.equal(state.logs.length, 0);
    assert.equal(state.lockCalls, 0, '预检被拒时不该进事务、更不该锁库存行');
  });

  it('被进货 / 退货明细引用同样拒绝（三表口径一致）', async () => {
    for (const refs of [
      { purchase: [{ productId: 42n, _count: { _all: 1 } }] },
      { returns: [{ productId: 42n, _count: { _all: 1 } }] },
    ] satisfies Array<Stub['refs']>) {
      const { service, state } = build({
        recordCount: 0,
        qty: new Prisma.Decimal('0.00'),
        refs,
      });
      await expectBiz(
        () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
        ERR.PRODUCT.IN_USE,
        '单据明细引用',
      );
      assert.equal(state.deleted, 0);
    }
  });

  it('负库存（无流水、无引用）→ 仍算有库存，拒绝删除', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('-1.00'),
    });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.HAS_STOCK,
      '仍有库存',
    );
    assert.equal(state.deleted, 0);
  });

  it('零库存但有历史流水、无引用 → 拒 HAS_RECORDS', async () => {
    const { service, state } = build({ recordCount: 7, qty: null });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.HAS_RECORDS,
      '7 条出入库流水',
    );
    assert.ok(state.refGroupByCalls > 0, '判定需先查单据引用（引用优先级最高）');
  });

  it('有库存且有历史流水 → 拒 HAS_STOCK（库存优先于流水）', async () => {
    const { service, state } = build({ recordCount: 5, qty: new Prisma.Decimal('2.00') });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.HAS_STOCK,
      '仍有库存',
    );
    assert.equal(state.deleted, 0);
  });

  it('被引用且有流水 → 拒 IN_USE（引用优先级最高）', async () => {
    const { service } = build({
      recordCount: 9,
      qty: new Prisma.Decimal('2.00'),
      refs: { sales: [{ productId: 42n, _count: { _all: 1 } }] },
    });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.IN_USE,
      '单据明细引用',
    );
  });

  it('零库存、无流水、无单据引用 → 清库存行并删除，操作日志留痕', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
    });
    const out = await service.delete({ id: 42, version: 1 }, operator, '10.0.0.1');
    assert.deepEqual(out, { success: true });
    assert.equal(state.lockCalls, 1, '内核第一步必须锁库存行（锁序 inventories → products）');
    assert.equal(state.purged, 1);
    assert.equal(state.deleted, 1);
    assert.equal(state.logs.length, 1);
    assert.equal(state.logs[0]?.targetDesc, '商品 得力 A4 复印纸（T2001）');
  });

  it('删除事务带 businessTxOptions（第二参），不是 Prisma 默认 5s/2s', async () => {

    const { service, state } = build({ recordCount: 0, qty: new Prisma.Decimal('0.00') });
    await service.delete({ id: 42, version: 1 }, operator, '10.0.0.1');
    assert.equal(state.txOpts.length, 1);
    const opts = state.txOpts[0];
    assert.ok(opts, '事务第二参必须存在');
    assert.equal(typeof opts.timeout, 'number');
    assert.equal(typeof opts.maxWait, 'number');
  });

  it('删除成功时日志 detail.before 是完整快照（删后规格/单位/价格只能靠它追溯）', async () => {

    const { service, state } = build({ recordCount: 0, qty: new Prisma.Decimal('0.00') });
    await service.delete({ id: 42, version: 1 }, operator, '10.0.0.1');
    const detail = state.logs[0]?.detail as { before?: Record<string, unknown> } | undefined;
    assert.ok(detail?.before, '日志 detail.before 必须存在');
    assert.equal(detail.before.name, '得力 A4 复印纸');
    assert.equal(detail.before.code, 'T2001');
    assert.equal(detail.before.spec, '500 张/包');
    assert.equal(detail.before.unitId, 1);

    assert.equal(detail.before.salePrice, '12.5');

    assert.equal(detail.before.purchasePrice, '8.8');
  });

  it('审计与删除同一事务：日志必须带 tx 分支', async () => {

    const { service, state } = build({ recordCount: 0, qty: new Prisma.Decimal('0.00') });
    await service.delete({ id: 42, version: 1 }, operator, '10.0.0.1');
    assert.deepEqual(state.logInTx, [true]);
  });

  it('审计写入失败 → 整笔失败（商品不会被删掉一半留下无痕记录）', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      logError: new Error('operation_logs 写入失败'),
    });
    await assert.rejects(() => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'), /operation_logs/);
    assert.deepEqual(
      state.logInTx,
      [true],
      '失败也必须来自 tx 分支（吞错的连接池分支不算数）',
    );
  });

  it('商品不存在 → NOT_FOUND，不进入删除事务', async () => {
    const { service, state } = build({ exists: false, recordCount: 0, qty: null });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.NOT_FOUND,
      '不存在',
    );
    assert.equal(state.deleted, 0);
    assert.equal(state.lockCalls, 0);
  });

  it('预检后、事务内已被另一路删掉（锁读 0 行）→ NOT_FOUND，且不写日志', async () => {

    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      locked: [],
    });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.NOT_FOUND,
      '不存在',
    );
    assert.equal(state.deleted, 0);
    assert.equal(state.logs.length, 0);
  });

  it('预检与删除之间并发插入单据/库存（FK 拦截）→ 翻成 IN_USE 而不是 500', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      deleteError: new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
        code: 'P2003',
        clientVersion: '0.0.0-test',
        meta: { field_name: 'sales_order_items_product_id_fkey' },
      }),
    });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.IN_USE,
      '库存或单据',
    );
    assert.equal(state.logs.length, 0);
  });

  it('预检通过但锁读版本已变（并发编辑在预检与锁读之间提交）→ VERSION_CONFLICT，不删不写日志', async () => {

    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      locked: [{ ...lockedRow, version: 5 }],
    });
    await expectBiz(
      () => service.delete({ id: 42, version: 1 }, operator, '10.0.0.1'),
      ERR.PRODUCT.VERSION_CONFLICT,
      '已被他人修改',
    );
    assert.equal(state.deleted, 0, '版本冲突时一行都不能删');
    assert.equal(state.purged, 0, '版本冲突时不能清库存');
    assert.equal(state.logs.length, 0, '版本冲突时不能写审计');
  });
});
