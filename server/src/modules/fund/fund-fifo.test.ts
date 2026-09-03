import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allocateFifo, derivePaymentStatus } from './fund-fifo.js';

/**
 * FIFO 冲抵纯函数单测（E5，9.10"改必须带测试"核心）：
 * 现结直冲 + 通用队列分摊；冲抵以单据金额为上限。
 */
describe('allocateFifo', () => {
  it('现结流水直冲本单，不入通用队列', () => {
    const orders = [
      { key: 'A', total: 30 },
      { key: 'B', total: 20 },
    ];
    const paid = allocateFifo(orders, [
      { amount: 30, directKey: 'A' }, // A 的现结
      { amount: 15, directKey: null }, // 通用收款 → FIFO 冲 B
    ]);
    assert.equal(paid.get('A'), 30);
    assert.equal(paid.get('B'), 15);
  });

  it('通用收款按单据顺序冲抵，单内上限', () => {
    const paid = allocateFifo(
      [
        { key: 'A', total: 30 },
        { key: 'B', total: 20 },
      ],
      [{ amount: 35 }],
    );
    assert.equal(paid.get('A'), 30);
    assert.equal(paid.get('B'), 5);
  });

  it('多余款项不回吐、不超单据金额（E1 负余额留在池外由余额推导）', () => {
    const paid = allocateFifo([{ key: 'A', total: 20 }], [{ amount: 35 }]);
    assert.equal(paid.get('A'), 20);
  });

  it('现结指向不存在的单据 → 落入通用队列', () => {
    const orders = [{ key: 'A', total: 10 }];
    const paid = allocateFifo(orders, [
      { amount: 4, directKey: 'GHOST' },
      { amount: 6 },
    ]);
    assert.equal(paid.get('A'), 10);
  });

  it('混合场景：现结 + 通用，多单多笔', () => {
    const orders = [
      { key: 'O1', total: 100 },
      { key: 'O2', total: 50 },
      { key: 'O3', total: 20 },
    ];
    const paid = allocateFifo(orders, [
      { amount: 60, directKey: 'O1' },
      { amount: 40 },
      { amount: 30 },
      { amount: 25, directKey: 'O3' },
    ]);
    // O1: 60 现结 + 40 通用 = 100；O2: 通用剩 30+25 中先冲 30；O3: 现结 20
    assert.equal(paid.get('O1'), 100);
    assert.equal(paid.get('O2'), 30);
    assert.equal(paid.get('O3'), 20);
  });
});

describe('derivePaymentStatus', () => {
  it('paid / partial / unpaid', () => {
    assert.equal(derivePaymentStatus(20, 20), 'paid');
    assert.equal(derivePaymentStatus(5, 20), 'partial');
    assert.equal(derivePaymentStatus(0, 20), 'unpaid');
  });
});
