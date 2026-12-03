import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { InventoryService, OPENING_STOCK_NEGATIVE_MESSAGE } from './inventory.service.js';

function makeService() {
  return new InventoryService({} as never);
}

describe('InventoryService 核心不变量守护', () => {
  it('changeStock 拒绝 0 变动且不触发任何锁或写 SQL', async () => {
    let touched = false;
    const tx = {
      $executeRaw: async () => {
        touched = true;
        return 0;
      },
      $queryRaw: async () => {
        touched = true;
        return [];
      },
    } as never;

    const svc = makeService();
    for (const zero of ['0', '0.00', '-0']) {
      await assert.rejects(
        () =>
          svc.changeStock(tx, {
            productId: 1n,
            changeQty: zero,
            bizType: INVENTORY_BIZ_TYPES.ADJUST,
          }),
        (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
      );
    }
    assert.equal(touched, false);
  });

  it('applyOpeningStock 拒绝负数且 0 静默跳过，均不触碰 DB', async () => {
    let touched = false;
    const tx = {
      $queryRaw: async () => {
        touched = true;
        return [];
      },
      inventoryRecord: {
        create: async () => {
          touched = true;
        },
      },
    } as never;

    const svc = makeService();
    await assert.rejects(
      () => svc.applyOpeningStock(tx, { productId: 1n, qty: '-1' }),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage === OPENING_STOCK_NEGATIVE_MESSAGE,
    );
    await svc.applyOpeningStock(tx, { productId: 1n, qty: '0.00' });
    assert.equal(touched, false);
  });
});
