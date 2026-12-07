import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import type { AuthUser } from '../../../../common/security/auth-context.js';
import type { OperationLogService } from '../../../../common/logger/operation-log.service.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { ProductDeleteService } from '../product-delete.service.js';

const operator: AuthUser = {
  id: 1n,
  username: '测试员',
  name: '测试员',
  tokenVersion: 0,
};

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
  locked?: LockedRow[];
  recordCount: number;
  qty: Prisma.Decimal | null;
  refs?: { sales?: RefGroup; returns?: RefGroup };
  deleteError?: unknown;
  logError?: unknown;
}

type RefGroup = Array<{ productId: bigint | null; _count: { _all: number } }>;

const build = (stub: Stub) => {
  const state = {
    deleted: 0,
    purged: 0,
    logs: [] as Array<Record<string, unknown>>,
    logInTx: [] as boolean[],
    txOpts: [] as Array<Record<string, unknown> | undefined>,
    sqlOrder: [] as string[],
  };
  const refs = {
    sales: stub.refs?.sales ?? [],
    returns: stub.refs?.returns ?? [],
  };
  const tx = {
    $queryRaw: async (q: unknown) => {
      const strings = Array.isArray(q)
        ? (q as string[])
        : ((q as { strings?: string[] })?.strings ?? []);
      const sql = strings.join('?');
      if (sql.includes('sales_order_items')) {
        state.sqlOrder.push('refs');
        const totals = new Map<bigint, number>();
        for (const group of [refs.sales, refs.returns]) {
          for (const row of group) {
            if (row.productId == null) continue;
            totals.set(row.productId, (totals.get(row.productId) ?? 0) + row._count._all);
          }
        }
        return [...totals].map(([productId, count]) => ({ productId, count }));
      }
      if (sql.includes('FROM inventories')) {
        state.sqlOrder.push('stock-lock');
        return stub.qty === null ? [] : [{ product_id: 42n, qty: String(stub.qty) }];
      }
      if (sql.includes('FROM products')) {
        state.sqlOrder.push('products-lock');
        return stub.locked ?? [lockedRow];
      }
      return [];
    },
    inventoryRecord: {
      groupBy: async () =>
        stub.recordCount > 0 ? [{ productId: 42n, _count: { _all: stub.recordCount } }] : [],
    },
    inventory: {
      deleteMany: async () => {
        state.purged += 1;
        return { count: 1 };
      },
    },
    product: {
      deleteMany: async () => {
        if (stub.deleteError) throw stub.deleteError;
        state.deleted += 1;
        return { count: 1 };
      },
    },
    brand: {
      findUnique: async () => ({ name: '得力' }),
    },
    operationLog: {
      create: async (args: { data: Record<string, unknown> }) => {
        state.logs.push(args.data);
      },
    },
  };
  const prisma = {
    $transaction: async (
      cb: (t: unknown) => Promise<unknown>,
      opts?: Record<string, unknown>,
    ) => {
      state.txOpts.push(opts);
      return cb(tx);
    },
  } as unknown as PrismaService;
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
  const service = new ProductDeleteService(prisma, opLog);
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

describe('ProductDeleteService.delete · 引用与库存预检', () => {
  it('被销售明细引用（无库存流水）→ 锁行复核后拒绝', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      refs: { sales: [{ productId: 42n, _count: { _all: 3 } }] },
    });
    await expectBiz(
      () => service.delete({ id: '42', version: 1 }, operator),
      ERR.PRODUCT.IN_USE,
      '3 条单据明细引用',
    );
    assert.equal(state.deleted, 0);
    assert.equal(state.purged, 0);
    assert.equal(state.logs.length, 0);
    assert.deepEqual(state.sqlOrder, ['products-lock', 'stock-lock', 'refs']);
  });

  it('被退货明细引用同样拒绝（两表口径一致）', async () => {
    for (const refs of [
      { returns: [{ productId: 42n, _count: { _all: 1 } }] },
    ] satisfies Array<Stub['refs']>) {
      const { service, state } = build({
        recordCount: 0,
        qty: new Prisma.Decimal('0.00'),
        refs,
      });
      await expectBiz(
        () => service.delete({ id: '42', version: 1 }, operator),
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
      () => service.delete({ id: '42', version: 1 }, operator),
      ERR.PRODUCT.HAS_STOCK,
      '仍有库存',
    );
    assert.equal(state.deleted, 0);
  });

  it('零库存但有历史流水、无引用 → 拒 HAS_RECORDS', async () => {
    const { service, state } = build({ recordCount: 7, qty: null });
    await expectBiz(
      () => service.delete({ id: '42', version: 1 }, operator),
      ERR.PRODUCT.HAS_RECORDS,
      '7 条出入库流水',
    );
    assert.ok(state.sqlOrder.includes('refs'), '判定需先查单据引用（引用优先级最高）');
  });

  it('有库存且有历史流水 → 拒 HAS_STOCK（库存优先于流水）', async () => {
    const { service, state } = build({ recordCount: 5, qty: new Prisma.Decimal('2.00') });
    await expectBiz(
      () => service.delete({ id: '42', version: 1 }, operator),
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
      () => service.delete({ id: '42', version: 1 }, operator),
      ERR.PRODUCT.IN_USE,
      '单据明细引用',
    );
  });

  it('零库存、无流水、无单据引用 → 清库存行并删除，操作日志留痕', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
    });
    const out = await service.delete({ id: '42', version: 1 }, operator);
    assert.deepEqual(out, { success: true });
    assert.deepEqual(
      state.sqlOrder,
      ['products-lock', 'stock-lock', 'refs'],
      '锁序 products → inventories，引用计数收尾',
    );
    assert.equal(state.purged, 1);
    assert.equal(state.deleted, 1);
    assert.equal(state.logs.length, 1);
    assert.equal(state.logs[0]?.targetDesc, '商品 得力 A4 复印纸（500 张/包，得力，T2001）');
  });

  it('删除事务带超时 options（第二参），不是 Prisma 默认 5s/2s', async () => {
    const { service, state } = build({ recordCount: 0, qty: new Prisma.Decimal('0.00') });
    await service.delete({ id: '42', version: 1 }, operator);
    assert.equal(state.txOpts.length, 1);
    const opts = state.txOpts[0];
    assert.ok(opts, '事务第二参必须存在');
    assert.equal(typeof opts.timeout, 'number');
    assert.equal(typeof opts.maxWait, 'number');
  });

  it('删除成功时日志 detail.snapshot 是完整快照（删后规格/单位/价格只能靠它追溯）', async () => {
    const { service, state } = build({ recordCount: 0, qty: new Prisma.Decimal('0.00') });
    await service.delete({ id: '42', version: 1 }, operator);
    const detail = state.logs[0]?.detail as { snapshot?: Record<string, unknown> } | undefined;
    assert.ok(detail?.snapshot, '日志 detail.snapshot 必须存在');
    assert.equal(detail.snapshot.name, '得力 A4 复印纸');
    assert.equal(detail.snapshot.code, 'T2001');
    assert.equal(detail.snapshot.spec, '500 张/包');
    assert.equal(detail.snapshot.brandName, '得力');
    assert.equal(detail.snapshot.unitId, '1');
    assert.equal(detail.snapshot.salePrice, '12.50');
    assert.equal(detail.snapshot.purchasePrice, '8.80');
  });

  it('审计与删除同一事务：日志必须带 tx 分支', async () => {
    const { service, state } = build({ recordCount: 0, qty: new Prisma.Decimal('0.00') });
    await service.delete({ id: '42', version: 1 }, operator);
    assert.deepEqual(state.logInTx, [true]);
  });

  it('审计写入失败 → 整笔失败（商品不会被删掉一半留下无痕记录）', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      logError: new Error('operation_logs 写入失败'),
    });
    await assert.rejects(() => service.delete({ id: '42', version: 1 }, operator), /operation_logs/);
    assert.deepEqual(
      state.logInTx,
      [true],
      '失败也必须来自 tx 分支（吞错的连接池分支不算数）',
    );
  });

  it('锁读 0 行（已被另一路删掉）→ NOT_FOUND，不锁库存、不删不写日志', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      locked: [],
    });
    await expectBiz(
      () => service.delete({ id: '42', version: 1 }, operator),
      ERR.PRODUCT.NOT_FOUND,
      '不存在',
    );
    assert.equal(state.deleted, 0);
    assert.equal(state.purged, 0);
    assert.equal(state.logs.length, 0);
    assert.deepEqual(state.sqlOrder, ['products-lock'], '无活行时不该再锁库存');
  });

  it('锁读行版本 ≠ 令牌（并发编辑已提交）→ VERSION_CONFLICT，不删不写日志', async () => {
    const { service, state } = build({
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      locked: [{ ...lockedRow, version: 5 }],
    });
    await expectBiz(
      () => service.delete({ id: '42', version: 1 }, operator),
      ERR.PRODUCT.VERSION_CONFLICT,
      '已被他人修改',
    );
    assert.equal(state.deleted, 0, '版本冲突时一行都不能删');
    assert.equal(state.purged, 0, '版本冲突时不能清库存');
    assert.equal(state.logs.length, 0, '版本冲突时不能写审计');
  });

  it('预检通过但 deleteMany 瞬间并发挂单（FK 拦截）→ 翻成 IN_USE 而不是 500', async () => {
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
      () => service.delete({ id: '42', version: 1 }, operator),
      ERR.PRODUCT.IN_USE,
      '库存或单据',
    );
    assert.equal(state.logs.length, 0);
  });
});
