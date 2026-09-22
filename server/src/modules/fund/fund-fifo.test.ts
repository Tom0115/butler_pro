import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allocateFifo, derivePaymentStatus } from './fund-fifo.js';

/**
 * FIFO 冲抵纯函数单测（E5，money.md"改必须带测试"核心）：
 * 现结直冲 + 通用队列分摊；冲抵以单据金额为上限。
 * money.md strict string：入参 DecInput（canonical 文本），出口一律整数分
 * （number 仅承载 2^53 内精确整数），转元文本由调用方 fromCents 完成。
 */
describe('allocateFifo', () => {
  it('现结流水直冲本单，不入通用队列', () => {
    const orders = [
      { key: 'A', total: '30.00' },
      { key: 'B', total: '20.00' },
    ];
    const paid = allocateFifo(orders, [
      { amount: '30.00', directKey: 'A' }, // A 的现结
      { amount: '15.00', directKey: null }, // 通用收款 → FIFO 冲 B
    ]);
    assert.equal(paid.get('A'), 3000);
    assert.equal(paid.get('B'), 1500);
  });

  it('通用收款按单据顺序冲抵，单内上限', () => {
    const paid = allocateFifo(
      [
        { key: 'A', total: '30.00' },
        { key: 'B', total: '20.00' },
      ],
      [{ amount: '35.00' }],
    );
    assert.equal(paid.get('A'), 3000);
    assert.equal(paid.get('B'), 500);
  });

  it('多余款项不回吐、不超单据金额（E1 负余额留在池外由余额推导）', () => {
    const paid = allocateFifo([{ key: 'A', total: '20.00' }], [{ amount: '35.00' }]);
    assert.equal(paid.get('A'), 2000);
  });

  it('现结指向不存在的单据 → 落入通用队列', () => {
    const orders = [{ key: 'A', total: '10.00' }];
    const paid = allocateFifo(orders, [
      { amount: '4.00', directKey: 'GHOST' },
      { amount: '6.00' },
    ]);
    assert.equal(paid.get('A'), 1000);
  });

  it('混合场景：现结 + 通用，多单多笔', () => {
    const orders = [
      { key: 'O1', total: '100.00' },
      { key: 'O2', total: '50.00' },
      { key: 'O3', total: '20.00' },
    ];
    const paid = allocateFifo(orders, [
      { amount: '60.00', directKey: 'O1' },
      { amount: '40.00' },
      { amount: '30.00' },
      { amount: '25.00', directKey: 'O3' },
    ]);
    // O1: 60 现结 + 40 通用 = 100；O2: 通用剩 30+25 中先冲 30；O3: 现结 20
    assert.equal(paid.get('O1'), 10000);
    assert.equal(paid.get('O2'), 3000);
    assert.equal(paid.get('O3'), 2000);
  });

  it('整数分精度：0.1/0.2 类浮点易漂值冲抵到分毫不差', () => {
    const orders = [
      { key: 'A', total: '0.30' }, // 0.1 + 0.2 的经典浮点坑位
      { key: 'B', total: '19.99' },
    ];
    const paid = allocateFifo(orders, [{ amount: '0.10' }, { amount: '0.20' }, { amount: '19.99' }]);
    assert.equal(paid.get('A'), 30);
    assert.equal(paid.get('B'), 1999);
  });

  it('整数分精度：多笔小额累加恰好收清，不漏一分钱', () => {
    // 100 笔 0.01 累加 = 1.00；整数分累加恒精确，杜绝浮点漂移导致永远 partial
    const orders = [{ key: 'A', total: '1.00' }];
    const payments = Array.from({ length: 100 }, () => ({ amount: '0.01' }));
    const paid = allocateFifo(orders, payments);
    assert.equal(paid.get('A'), 100);
    assert.equal(derivePaymentStatus(paid.get('A')!, 100), 'paid');
  });

  it('两位小数字符串输入（DB decimal 文本）精确冲抵', () => {
    const paid = allocateFifo(
      [
        { key: 'A', total: '33.33' },
        { key: 'B', total: '66.67' },
      ],
      [{ amount: '50.00' }, { amount: '50.00' }],
    );
    assert.equal(paid.get('A'), 3333);
    assert.equal(paid.get('B'), 6667);
  });
});

describe('derivePaymentStatus（整数分精确比较）', () => {
  it('paid / partial / unpaid', () => {
    assert.equal(derivePaymentStatus(2000, 2000), 'paid');
    assert.equal(derivePaymentStatus(500, 2000), 'partial');
    assert.equal(derivePaymentStatus(0, 2000), 'unpaid');
  });

  it('分为单位比较无浮点边界：0.1+0.2 的坑位不复存在', () => {
    assert.equal(derivePaymentStatus(30, 30), 'paid'); // 0.30 元
    assert.equal(derivePaymentStatus(1999, 1999), 'paid'); // 19.99 元
  });
});
