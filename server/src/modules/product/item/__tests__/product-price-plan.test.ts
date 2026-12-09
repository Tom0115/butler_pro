import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRICE_TARGET } from '@butler/api-contracts';
import { MoneyError } from '@butler/money-kernel';
import {
  normalizeNextPrices,
  resolvePriceUpdate,
  type LockedPrices,
} from '../product-price-plan.js';

const LOCKED: LockedPrices = { salePrice: '19.90', purchasePrice: '12.00' };

const LOCKED_PURCHASE_EMPTY: LockedPrices = { salePrice: '19.90', purchasePrice: null };

describe('normalizeNextPrices · 三态归一单源', () => {
  it('两价都省略：空对象（undefined=不改）', () => {
    assert.deepEqual(normalizeNextPrices({}), {});
  });

  it('文本归一为 canonical 两位（21 → 21.00，3.5 → 3.50）', () => {
    assert.deepEqual(normalizeNextPrices({ salePrice: '21', purchasePrice: '3.5' }), {
      salePrice: '21.00',
      purchasePrice: '3.50',
    });
  });

  it('显式 null 原样保留（null=清空，不做 ?? 收口）', () => {
    assert.deepEqual(normalizeNextPrices({ purchasePrice: null }), { purchasePrice: null });
  });

  it('负价拒（NEGATIVE_NOT_ALLOWED），归一发生在进事务之前', () => {
    assert.throws(
      () => normalizeNextPrices({ salePrice: '-1' }),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
    assert.throws(
      () => normalizeNextPrices({ purchasePrice: '-0.01' }),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
  });
});

describe('resolvePriceUpdate · 期望价 CAS', () => {
  it('expectedSalePrice 与锁内值不符：conflict 且带出当前两价', () => {
    const plan = resolvePriceUpdate({
      next: { salePrice: '30.00' },
      expected: { expectedSalePrice: '18.00' },
      locked: LOCKED,
    });
    assert.deepEqual(plan, { kind: 'conflict', current: LOCKED });
  });

  it('expectedPurchasePrice 不符（值对值、值对空、空对值三形态都拒）', () => {
    assert.equal(
      resolvePriceUpdate({
        next: { purchasePrice: '20.00' },
        expected: { expectedPurchasePrice: '9.00' },
        locked: LOCKED,
      }).kind,
      'conflict',
    );
    assert.equal(
      resolvePriceUpdate({
        next: { purchasePrice: '20.00' },
        expected: { expectedPurchasePrice: null },
        locked: LOCKED,
      }).kind,
      'conflict',
    );
    assert.equal(
      resolvePriceUpdate({
        next: { purchasePrice: null },
        expected: { expectedPurchasePrice: '12.00' },
        locked: LOCKED_PURCHASE_EMPTY,
      }).kind,
      'conflict',
    );
  });

  it('期望价数值相等（19.9 vs 19.90）放行，不误报冲突', () => {
    const plan = resolvePriceUpdate({
      next: { salePrice: '30.00' },
      expected: { expectedSalePrice: '19.9' },
      locked: LOCKED,
    });
    assert.notEqual(plan.kind, 'conflict');
  });

  it('conflict 优先于变更推导：期望价不符时同值请求也拒', () => {
    const plan = resolvePriceUpdate({
      next: { salePrice: '19.90' },
      expected: { expectedSalePrice: '18.00' },
      locked: LOCKED,
    });
    assert.deepEqual(plan, { kind: 'conflict', current: LOCKED });
  });
});

describe('resolvePriceUpdate · 变更推导', () => {
  it('两价都省略：noop', () => {
    assert.deepEqual(resolvePriceUpdate({ next: {}, expected: {}, locked: LOCKED }), {
      kind: 'noop',
    });
  });

  it('同值（数值相等）：noop', () => {
    assert.deepEqual(
      resolvePriceUpdate({
        next: { salePrice: '19.9' },
        expected: { expectedSalePrice: '19.90' },
        locked: LOCKED,
      }),
      { kind: 'noop' },
    );
  });

  it('只改售价：patch 单键、changes 只含 sale、changedFields 单项', () => {
    const plan = resolvePriceUpdate({
      next: { salePrice: '21.00' },
      expected: { expectedSalePrice: '19.90' },
      locked: LOCKED,
    });
    assert.deepEqual(plan, {
      kind: 'write',
      patch: { salePrice: '21.00' },
      changes: [{ target: PRICE_TARGET.SALE, from: '19.90', to: '21.00' }],
      changedFields: ['salePrice'],
    });
  });

  it('清空进货价：patch 显式 null、change 落 to=null', () => {
    const plan = resolvePriceUpdate({
      next: { purchasePrice: null },
      expected: { expectedPurchasePrice: '12.00' },
      locked: LOCKED,
    });
    assert.deepEqual(plan, {
      kind: 'write',
      patch: { purchasePrice: null },
      changes: [{ target: PRICE_TARGET.PURCHASE, from: '12.00', to: null }],
      changedFields: ['purchasePrice'],
    });
  });

  it('首次设置进货价（锁内为 null）：change 的 from=null', () => {
    const plan = resolvePriceUpdate({
      next: { purchasePrice: '8.00' },
      expected: { expectedPurchasePrice: null },
      locked: LOCKED_PURCHASE_EMPTY,
    });
    assert.deepEqual(plan, {
      kind: 'write',
      patch: { purchasePrice: '8.00' },
      changes: [{ target: PRICE_TARGET.PURCHASE, from: null, to: '8.00' }],
      changedFields: ['purchasePrice'],
    });
  });

  it('两价同改：changes 两行按售价→进货价序，patch 两键', () => {
    const plan = resolvePriceUpdate({
      next: { salePrice: '21.00', purchasePrice: null },
      expected: { expectedSalePrice: '19.90', expectedPurchasePrice: '12.00' },
      locked: LOCKED,
    });
    assert.deepEqual(plan, {
      kind: 'write',
      patch: { salePrice: '21.00', purchasePrice: null },
      changes: [
        { target: PRICE_TARGET.SALE, from: '19.90', to: '21.00' },
        { target: PRICE_TARGET.PURCHASE, from: '12.00', to: null },
      ],
      changedFields: ['salePrice', 'purchasePrice'],
    });
  });

  it('进货价未变而售价变：purchase 不出现在 patch 与 changes', () => {
    const plan = resolvePriceUpdate({
      next: { salePrice: '21.00' },
      expected: { expectedSalePrice: '19.90', expectedPurchasePrice: '12.00' },
      locked: LOCKED,
    });
    assert.deepEqual(plan, {
      kind: 'write',
      patch: { salePrice: '21.00' },
      changes: [{ target: PRICE_TARGET.SALE, from: '19.90', to: '21.00' }],
      changedFields: ['salePrice'],
    });
  });
});
