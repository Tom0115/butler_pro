import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import type { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { ProductInsertService } from './product-insert.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { ProductService } from './product.service.js';

// 单删引用预检（2026-11-04 商品域审查）：此前只查「库存流水 + 库存量」，而销售明细的商品外键当时是 SET NULL——
// 被销售单引用、又没有库存流水的行（历史数据/导入数据，正常开单必有流水）可以被删掉，单据行静默退化成自定义行。
// 批删却查销售/盘点明细，两条删除入口口径不一致。现在单删与批删共用 product-reference 的四类明细口径，
// 且负库存不再被「qty > 0」漏放（purgeZeroStock 只删 qty <= 0，漏放等于静默删痕迹）。

const operator: JwtUserPayload = { sub: '1', username: '测试员', name: '测试员', tokenVersion: 0 };

interface Refs {
  sales: Array<{ productId: bigint | null }>;
  purchase: Array<{ productId: bigint | null }>;
  returns: Array<{ productId: bigint | null }>;
  stocktakes: Array<{ productId: bigint | null }>;
}

interface Stub {
  row: { name: string; code: string } | null;
  recordCount: number;
  qty: Prisma.Decimal | null;
  refs?: Partial<Refs>;
  // delete 抛错用于模拟 FK 兜底（并发插入单据）
  deleteError?: unknown;
}

const build = (stub: Stub) => {
  const state = { deleted: 0, purged: 0, logs: [] as Array<Record<string, unknown>> };
  const refs: Refs = {
    sales: [],
    purchase: [],
    returns: [],
    stocktakes: [],
    ...stub.refs,
  };
  // 事务内只用到 product.delete；applyStatementBudget 在无请求预算时是空操作
  const tx = {
    product: {
      delete: async () => {
        if (stub.deleteError) throw stub.deleteError;
        state.deleted += 1;
        return {};
      },
    },
  };
  const prisma = {
    product: { findUnique: async () => stub.row },
    inventoryRecord: { count: async () => stub.recordCount },
    inventory: { findUnique: async () => (stub.qty === null ? null : { qty: stub.qty }) },
    // product-reference 的四类明细：并行查询，漏一个方法就是 TypeError，不会静默放过
    salesOrderItem: { findMany: async () => refs.sales },
    purchaseItem: { findMany: async () => refs.purchase },
    saleReturnItem: { findMany: async () => refs.returns },
    stocktakingItem: { findMany: async () => refs.stocktakes },
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
  } as unknown as PrismaService;
  const inventory = {
    purgeZeroStock: async () => {
      state.purged += 1;
    },
  } as unknown as InventoryService;
  const opLog = {
    log: async (args: Record<string, unknown>) => {
      state.logs.push(args);
    },
  } as unknown as OperationLogService;
  const service = new ProductService(prisma, inventory, opLog, {} as ProductInsertService);
  return { service, state };
};

const row = { name: '得力 A4 复印纸', code: 'T2001' };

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
      row,
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      refs: { sales: [{ productId: 42n }] },
    });
    await expectBiz(() => service.delete(42, operator, '10.0.0.1'), ERR.PRODUCT.IN_USE, '单据明细引用');
    assert.equal(state.deleted, 0);
    assert.equal(state.purged, 0);
    assert.equal(state.logs.length, 0);
  });

  it('被进货 / 退货 / 盘点明细引用同样拒绝（四表口径一致）', async () => {
    for (const refs of [
      { purchase: [{ productId: 42n }] },
      { returns: [{ productId: 42n }] },
      { stocktakes: [{ productId: 42n }] },
    ] satisfies Array<Partial<Refs>>) {
      const { service, state } = build({
        row,
        recordCount: 0,
        qty: new Prisma.Decimal('0.00'),
        refs,
      });
      await expectBiz(() => service.delete(42, operator, '10.0.0.1'), ERR.PRODUCT.IN_USE, '单据明细引用');
      assert.equal(state.deleted, 0);
    }
  });

  it('负库存（无流水、无引用）→ 仍算有库存，拒绝删除', async () => {
    const { service, state } = build({
      row,
      recordCount: 0,
      qty: new Prisma.Decimal('-1.00'),
    });
    await expectBiz(() => service.delete(42, operator, '10.0.0.1'), ERR.PRODUCT.HAS_STOCK, '仍有库存');
    assert.equal(state.deleted, 0);
  });

  it('有库存流水 → 拒绝（原有口径不变）', async () => {
    const { service } = build({ row, recordCount: 1, qty: null });
    await expectBiz(() => service.delete(42, operator, '10.0.0.1'), ERR.PRODUCT.IN_USE, '出入库流水');
  });

  it('零库存、无流水、无单据引用 → 清库存行并删除，操作日志留痕', async () => {
    const { service, state } = build({
      row,
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
    });
    const out = await service.delete(42, operator, '10.0.0.1');
    assert.deepEqual(out, { success: true });
    assert.equal(state.purged, 1);
    assert.equal(state.deleted, 1);
    assert.equal(state.logs.length, 1);
    assert.equal(state.logs[0]?.targetDesc, '商品 得力 A4 复印纸（T2001）');
  });

  it('商品不存在 → NOT_FOUND，不进入删除事务', async () => {
    const { service, state } = build({ row: null, recordCount: 0, qty: null });
    await expectBiz(() => service.delete(42, operator, '10.0.0.1'), ERR.PRODUCT.NOT_FOUND, '不存在');
    assert.equal(state.deleted, 0);
  });

  it('预检与删除之间并发插入单据/库存（FK 拦截）→ 翻成 IN_USE 而不是 500', async () => {
    const { service, state } = build({
      row,
      recordCount: 0,
      qty: new Prisma.Decimal('0.00'),
      deleteError: new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
        code: 'P2003',
        clientVersion: '0.0.0-test',
        meta: { field_name: 'sales_order_items_product_id_fkey' },
      }),
    });
    await expectBiz(() => service.delete(42, operator, '10.0.0.1'), ERR.PRODUCT.IN_USE, '库存或单据');
    assert.equal(state.logs.length, 0);
  });
});
