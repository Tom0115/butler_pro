import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from 'decimal.js';
import {
  add,
  costText,
  costTextStrict,
  dec,
  describe as describeInput,
  div,
  fromCents,
  MoneyDecimal,
  moneyText,
  moneyTextStrict,
  mul,
  qtyText,
  round2,
  round4,
  sub,
  toCents,
} from './engine.js';
import { allocate, applyDiscountRate, inclusiveSplit, invoiceReference, lineAmount, taxOf } from './rules.js';
import { DEFAULT_TAX_RATE, TAX_RATE_OPTIONS } from './constants.js';
import { MoneyError } from './money-error.js';

// 金额计算内核单测（AGENTS backend.md 钱相关设计，2026-09-05 strict string 定稿；
// 2026-09-20 内核下沉 @butler/money-core，用例随迁，server 侧不再重复持有）：
// 入参一律 DecInput（string/Decimal，number 禁入并有运行时护栏）；
// 重点验证舍入口径（half-up）、分摊守恒（Σ ≡ 总额，BigInt 精确）与 number 禁入。

// 绕过类型系统模拟"运行时混入 number"的脏输入
const dirtyNumber = (n: number) => n as unknown as string;

describe('dec() 外部 Decimal 实例归一（2026-10-22 审计）', () => {  // Prisma 的 Decimal = decimal.js 默认实例（precision 20）。若 dec() 原样放行，
  // mul/div 就会用 20 位有效数字静默舍入——DB 读出的每个金额都是这种实例。
  const LowPrecision = Decimal.clone({ precision: 20 });

  it('外部实例被重建为内核实例（precision 50）', () => {
    const foreign = new LowPrecision('12.34');
    assert.equal(Decimal.isDecimal(foreign), true);
    const normalized = dec(foreign);
    // decimal.js 各 clone 共享 prototype（instanceof 恒真），只能靠 constructor 区分
    assert.equal((normalized.constructor as unknown), MoneyDecimal as unknown);
    assert.equal(
      (normalized.constructor as unknown as { precision: number }).precision,
      50,
    );
  });

  it('大数相乘不再丢尾数：DB Decimal 入参与 string 入参结果一致', () => {
    const foreign = new LowPrecision('9999999999.99');
    const fromForeign = mul(foreign, '9999999999.99');
    const fromString = mul('9999999999.99', '9999999999.99');
    assert.equal(fromForeign.toFixed(), fromString.toFixed());
    assert.equal(fromString.toFixed(), '99999999999800000000.0001');
  });

  it('内核实例直接复用（不做无谓重建）', () => {
    const own = new MoneyDecimal('1.23');
    assert.equal(dec(own), own);
  });
});

describe('money 基础运算', () => {
  it('十进制精确：0.1 + 0.2 = 0.30（JS number 是 0.30000000000000004）', () => {
    assert.equal(add('0.1', '0.2').toFixed(2), '0.30');
  });

  it('mul × round2：行金额 half-up 舍入', () => {
    assert.equal(round2(mul('3', '33.335')).toFixed(2), '100.01'); // 100.005 → 100.01
    assert.equal(round2(mul('2.5', '4.229')).toFixed(2), '10.57'); // 10.5725 → 10.57
  });

  it('round2 边界：1.005/2.675 half-up 进位', () => {
    assert.equal(round2('1.005').toFixed(2), '1.01');
    assert.equal(round2('2.675').toFixed(2), '2.68');
    assert.equal(round2('1.004').toFixed(2), '1.00');
  });

  it('round4：成本/均价 4 位', () => {
    assert.equal(round4(div('100', '3')).toFixed(4), '33.3333');
  });

  it('sub/add 接受 string 与 Decimal 混合', () => {
    assert.equal(sub('10', '0.1').toFixed(2), '9.90');
    assert.equal(add(dec('1.1'), new Decimal(2), '3').toFixed(2), '6.10');
  });

  it('number 禁入：绕过类型混入运行时 fail-fast（strict string 模式）', () => {
    assert.throws(() => dec(dirtyNumber(0.1)), MoneyError);
    assert.throws(() => moneyText(dirtyNumber(12)), MoneyError);
    assert.throws(() => add('1', dirtyNumber(2)), MoneyError);
    assert.throws(() => dec(''), MoneyError);
    assert.throws(() => dec('abc'), MoneyError);
  });

  it('dec 形态预检与契约谓词同源：非十进制文本形态 fail-fast', () => {
    assert.throws(() => dec('1e3'), MoneyError); // 科学计数（wire 层同样拒绝）
    assert.throws(() => dec('+5'), MoneyError);
    assert.throws(() => dec('.5'), MoneyError);
    assert.throws(() => dec('5.'), MoneyError);
    assert.throws(() => dec(' 12'), MoneyError);
    assert.throws(() => dec('1.23456'), MoneyError); // 超 4 位小数 = 未取整中间值误序列化
    assert.equal(dec('1.2345').toFixed(4), '1.2345'); // 成本文本 4 位（最宽合法形态）放行
    assert.equal(dec('-0.00').toFixed(2), '0.00'); // 带符号零形态放行（出口归一在 round2/moneyText）
  });

  it('div 除 0 抛错', () => {
    assert.throws(() => div('10', '0'), MoneyError);
  });

  it('-0 归一：负数乘 0 输出 0 而非 "-0"', () => {
    const v = round2(mul('-1', '0'));
    assert.equal(v.toFixed(2), '0.00');
    assert.equal(v.isNegative(), false);
  });

  it('值域护栏：超出 decimal(12,2) 上限抛 MONEY_OUT_OF_RANGE', () => {
    assert.throws(() => round2('99999999999.99'), (e: unknown) => {
      assert.ok(e instanceof MoneyError);
      assert.equal(e.code, 'MONEY_OUT_OF_RANGE');
      return true;
    });
    assert.throws(() => lineAmount('9999999999.99', '2'), MoneyError);
  });
});

describe('applyDiscountRate 折扣价折算（M4 开单）', () => {
  it('折扣率百分比语义：10 元 × 88.5% = 8.85（88.5 = 8.85 折）', () => {
    assert.equal(applyDiscountRate('10', 88.5).toFixed(2), '8.85');
  });

  it('唯一取整点在折扣价：100 × 33.335% 半入到分 = 33.34', () => {
    assert.equal(applyDiscountRate('100', 33.335).toFixed(2), '33.34');
  });

  it('rate=100 无折扣，等于原价', () => {
    assert.equal(applyDiscountRate('12.34', 100).toFixed(2), '12.34');
  });

  it('非十进制语义的 double 尾数不污染半入边界', () => {
    // 9.99 × 88.5% = 8.84115 → 8.84；若 88.5 以 double 全值参与仍是同一结果，
    // 此用例锁定 String(rate) 通道不回归
    assert.equal(applyDiscountRate('9.99', 88.5).toFixed(2), '8.84');
  });

  it('非法折扣率 fail-fast（0 / 超过 100 / NaN）', () => {
    assert.throws(() => applyDiscountRate('10', 0), MoneyError);
    assert.throws(() => applyDiscountRate('10', 100.01), MoneyError);
    assert.throws(() => applyDiscountRate('10', Number.NaN), MoneyError);
  });
});

describe('lineAmount 行金额（唯一取整点）', () => {
  it('整数数量：2.55 × 3 = 7.65 精确', () => {
    assert.equal(lineAmount('2.55', '3').toFixed(2), '7.65');
  });

  it('小数数量：2.55 × 0.5 = 1.275 → 1.28（half-up）', () => {
    assert.equal(lineAmount('2.55', '0.5').toFixed(2), '1.28');
  });
});

describe('taxOf 行税额（价外税，计入应收）', () => {
  it('默认税率必须落在候选清单内（DEFAULT_TAX_RATE 守卫）', () => {
    assert.ok((TAX_RATE_OPTIONS as readonly number[]).includes(DEFAULT_TAX_RATE));
    // 金额 100 时税额 = 税率本身，顺带验证默认值可直接参与折算
    assert.equal(taxOf('100', DEFAULT_TAX_RATE).toFixed(2), DEFAULT_TAX_RATE.toFixed(2));
  });

  it('自由输入税率（非枚举值）：100 × 13.5% = 13.50', () => {
    assert.equal(taxOf('100', 13.5).toFixed(2), '13.50');
  });

  it('基本折算：100 × 13% = 13.00；价税合计 = 金额 + 税额 恒等', () => {
    const tax = taxOf('100', 13);
    assert.equal(tax.toFixed(2), '13.00');
    assert.equal(add('100', tax).toFixed(2), '113.00');
  });

  it('half-up 取整：12.35 × 13% = 1.6055 → 1.61', () => {
    assert.equal(taxOf('12.35', 13).toFixed(2), '1.61');
  });

  it('微小金额税额取整为 0：0.01 × 13% = 0.00', () => {
    assert.equal(taxOf('0.01', 13).toFixed(2), '0.00');
  });

  it('免税（税率 0）恒为 0；税率 100 等于金额本身', () => {
    assert.equal(taxOf('88.88', 0).toFixed(2), '0.00');
    assert.equal(taxOf('88.88', 100).toFixed(2), '88.88');
  });

  it('金额 0 无税；结果 -0 归一为 0.00', () => {
    assert.equal(taxOf('0', 13).toFixed(2), '0.00');
    assert.equal(taxOf('0', 13).isNegative(), false);
  });

  it('非法税率 fail-fast（负数 / 超 100 / NaN / number 外类型）', () => {
    assert.throws(() => taxOf('10', -1), MoneyError);
    assert.throws(() => taxOf('10', 100.01), MoneyError);
    assert.throws(() => taxOf('10', Number.NaN), MoneyError);
    assert.throws(() => taxOf('10', '13' as unknown as number), MoneyError);
  });
});

describe('allocate 最大余数法分摊（BigInt 精确整数分）', () => {
  it('100 元分 3 等份 = 33.34/33.33/33.33', () => {
    const parts = allocate('100', ['1', '1', '1']);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['33.34', '33.33', '33.33']);
  });

  it('10 元分 3 等份 = 3.34/3.33/3.33', () => {
    const parts = allocate('10', ['1', '1', '1']);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['3.34', '3.33', '3.33']);
  });

  it('按权重分摊且守恒（运费摊销场景，混合小数位权重）', () => {
    const parts = allocate('12.35', ['100', '235.5', '0.25']);
    const sum = parts.reduce<Decimal>((acc, p) => acc.plus(p), new Decimal(0));
    assert.equal(sum.toFixed(2), '12.35');
  });

  it('权重为 0 的份额得 0', () => {
    const parts = allocate('90', ['2', '0', '1']);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['60.00', '0.00', '30.00']);
  });

  it('总额为 0 全部为 0', () => {
    const parts = allocate('0', ['1', '2', '3']);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['0.00', '0.00', '0.00']);
  });

  it('可整除场景精确无近似：1 元按 0.1/0.2/0.7 分摊', () => {
    const parts = allocate('1', ['0.1', '0.2', '0.7']);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['0.10', '0.20', '0.70']);
  });

  it('混合小数位权重精确升整：0.03 按 0.1/0.001 分摊', () => {
    // W=[100,1] S=101 T=3：理论份额 2.9703/0.0297 → floor=[2,0]，尾差 1 分给小数部分最大者 → [0.03, 0.00]
    const parts = allocate('0.03', ['0.1', '0.001']);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['0.03', '0.00']);
  });

  it('个别负权重（总和为正）按 floor 语义精确处理', () => {
    // W=[5,-1] S=4 T=1000：floor=[1250,-250] → [12.50, -2.50]，Σ ≡ 10.00
    const parts = allocate('10', ['5', '-1']);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['12.50', '-2.50']);
  });

  it('随机守恒：100 组随机分摊 Σ ≡ 总额（分不变）', () => {
    let seed = 20260905;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 100; i++) {
      const total = fromCents(Math.round(rand() * 10000000)).toFixed(2); // 最多两位小数
      const n = 1 + Math.floor(rand() * 8);
      const weights = Array.from({ length: n }, () => fromCents(Math.round(rand() * 10000)).toFixed(2));
      const parts = allocate(total, weights);
      const sumCents = parts.reduce((acc, p) => acc + toCents(p), 0);
      assert.equal(sumCents, toCents(total), `total=${total} weights=${weights}`);
    }
  });

  it('负总额 / 空权重 / 全 0 权重抛错', () => {
    assert.throws(() => allocate('-1', ['1']), /不能为负/);
    assert.throws(() => allocate('10', []), /不能为空/);
    assert.throws(() => allocate('10', ['0', '0']), /须为正/);
  });
});

describe('inclusiveSplit 价税合计倒挤拆分（开票参考净额口径）', () => {
  it('与价外正算恒等：113 ÷ 1.13 = 100.00 + 13.00；101 ÷ 1.01 = 100.00 + 1.00', () => {
    assert.equal(inclusiveSplit('113', 13).net.toFixed(2), '100.00');
    assert.equal(inclusiveSplit('113', 13).tax.toFixed(2), '13.00');
    assert.equal(inclusiveSplit('101', 1).net.toFixed(2), '100.00');
    assert.equal(inclusiveSplit('101', 1).tax.toFixed(2), '1.00');
  });

  it('倒挤恒等：net + tax ≡ 价税合计（除不尽场景无尾差）', () => {
    for (const g of ['0.57', '100.00', '12.35', '998.77', '1.13']) {
      const { net, tax } = inclusiveSplit(g, 13);
      assert.equal(add(net, tax).toFixed(2), round2(g).toFixed(2), `gross=${g}`);
    }
  });

  it('税率 0：net = 价税合计、tax = 0；金额 0 同样三零语义', () => {
    assert.equal(inclusiveSplit('88.88', 0).net.toFixed(2), '88.88');
    assert.equal(inclusiveSplit('88.88', 0).tax.toFixed(2), '0.00');
    assert.equal(inclusiveSplit('0', 13).net.toFixed(2), '0.00');
    assert.equal(inclusiveSplit('0', 13).tax.toFixed(2), '0.00');
  });

  it('负价税合计 / 非法税率 fail-fast（与 taxOf 同防线）', () => {
    assert.throws(() => inclusiveSplit('-1', 13), /不能为负/);
    assert.throws(() => inclusiveSplit('10', -1), MoneyError);
    assert.throws(() => inclusiveSplit('10', 100.01), MoneyError);
    assert.throws(() => inclusiveSplit('10', Number.NaN), MoneyError);
  });
});

describe('invoiceReference 开票参考推导（优惠净额税基，net+tax ≡ gross）', () => {
  // 回归（2026-10-21 审计）：非法税率必须在**两条分支**都被拒绝。
  // 原来「无优惠」分支直接取行快照、从不调用 assertTaxRate，于是同一个函数对
  // 同一非法输入（101）视优惠是否为 0 而报错或不报错——防御不一致。
  it('非法税率在「无优惠」与「有优惠」两条分支一致报错', () => {
    const bad = [{ amount: '10.00', taxAmount: '1.30', taxRate: 101 }];
    assert.throws(() => invoiceReference(bad, '0'), /税率须在 0–100 之间/);
    assert.throws(() => invoiceReference(bad, '5.00'), /税率须在 0–100 之间/);
  });

  it('无优惠：直接取行快照——Σ行税额 / Σ行金额 / Σ行价税，行级输出同快照', () => {
    const r = invoiceReference(
      [
        { amount: '100.00', taxAmount: '13.00', taxRate: 13 },
        { amount: '50.00', taxAmount: '0.00', taxRate: 0 },
      ],
      '0',
    );
    assert.equal(r.net, '150.00');
    assert.equal(r.tax, '13.00');
    assert.equal(r.gross, '163.00');
    assert.deepEqual(r.lines, [
      { net: '100.00', tax: '13.00', gross: '113.00' },
      { net: '50.00', tax: '0.00', gross: '50.00' },
    ]);
  });

  it('有优惠：优惠按行价税占比摊到行、行内倒挤，Σ(net+tax) ≡ Σ价税 − 优惠', () => {
    // 行价税 [113, 50]、优惠 10 → 分摊 [6.93, 3.07] → 净价税 [106.07, 46.93]
    // → 行1（13%）93.87 + 12.20，行2（0%）46.93 + 0.00
    const r = invoiceReference(
      [
        { amount: '100.00', taxAmount: '13.00', taxRate: 13 },
        { amount: '50.00', taxAmount: '0.00', taxRate: 0 },
      ],
      '10.00',
    );
    assert.equal(r.net, '140.80');
    assert.equal(r.tax, '12.20');
    assert.equal(r.gross, '153.00');
    assert.deepEqual(r.lines, [
      { net: '93.87', tax: '12.20', gross: '106.07' },
      { net: '46.93', tax: '0.00', gross: '46.93' },
    ]);
  });

  it('全免税有优惠：net = 净价税合计、tax 恒 0', () => {
    const r = invoiceReference(
      [
        { amount: '100.00', taxAmount: '0.00', taxRate: 0 },
        { amount: '100.00', taxAmount: '0.00', taxRate: 0 },
      ],
      '1.00',
    );
    assert.equal(r.net, '199.00');
    assert.equal(r.tax, '0.00');
    assert.equal(r.gross, '199.00');
  });

  it('优惠钳制：负优惠归 0（同无优惠）；优惠 ≥ Σ价税时净参考为 0', () => {
    const items = [
      { amount: '100.00', taxAmount: '13.00', taxRate: 13 },
      { amount: '50.00', taxAmount: '0.00', taxRate: 0 },
    ];
    const neg = invoiceReference(items, '-5.00');
    assert.equal(neg.gross, '163.00');
    assert.equal(neg.tax, '13.00');
    const full = invoiceReference(items, '999.00');
    assert.equal(full.net, '0.00');
    assert.equal(full.tax, '0.00');
    assert.equal(full.gross, '0.00');
  });

  it('空明细 / 全零金额单返回三零（全零单行级输出同为三零）', () => {
    assert.deepEqual(invoiceReference([], '0'), { net: '0.00', tax: '0.00', gross: '0.00', lines: [] });
    assert.deepEqual(
      invoiceReference([{ amount: '0.00', taxAmount: '0.00', taxRate: 13 }], '0'),
      { net: '0.00', tax: '0.00', gross: '0.00', lines: [{ net: '0.00', tax: '0.00', gross: '0.00' }] },
    );
  });

  it('随机恒等：net + tax ≡ gross 且 gross ≡ Σ行价税 − 钳后优惠；行级 net+tax ≡ 行 gross 且 Σ行 ≡ 合计（100 组）', () => {
    let seed = 20260926;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 100; i++) {
      const n = 1 + Math.floor(rand() * 5);
      const items = Array.from({ length: n }, () => {
        const amount = fromCents(Math.round(rand() * 500000)).toFixed(2);
        const rate = [0, 1, 3, 6, 9, 13][Math.floor(rand() * 6)]!;
        return { amount, taxAmount: taxOf(amount, rate).toFixed(2), taxRate: rate };
      });
      const sumGross = add(...items.map((it) => add(it.amount, it.taxAmount)));
      const discount = fromCents(Math.round(rand() * toCents(sumGross))).toFixed(2);
      const r = invoiceReference(items, discount);
      assert.equal(add(r.net, r.tax).toFixed(2), r.gross, `items=${JSON.stringify(items)} d=${discount}`);
      assert.equal(r.gross, sub(sumGross, discount).toFixed(2), `items=${JSON.stringify(items)} d=${discount}`);
      for (const l of r.lines) {
        assert.equal(add(l.net, l.tax).toFixed(2), l.gross);
      }
      assert.equal(
        add(...r.lines.map((l) => l.gross)).toFixed(2),
        r.gross,
        `行级合计 ≡ 单头合计 items=${JSON.stringify(items)} d=${discount}`,
      );
    }
  });
});

describe('moneyText / qtyText / costText wire 出口（backend.md string 模式）', () => {
  it('canonical 两位小数文本：混合输入统一归一', () => {
    assert.equal(moneyText('12.3'), '12.30');
    assert.equal(moneyText('1.005'), '1.01'); // half-up
    assert.equal(moneyText(round2('3.33')), '3.33');
    assert.equal(qtyText('0.5'), '0.50');
  });

  it('-0 归一与负数文本', () => {
    assert.equal(moneyText(mul('-1', '0')), '0.00');
    assert.equal(moneyText('-5.05'), '-5.05');
    assert.equal(moneyText('-0.001'), '0.00'); // round2 后为 -0 → 归一为 0.00
  });

  it('costText canonical 四位小数文本', () => {
    assert.equal(costText(div('100', '3')), '33.3333');
    assert.equal(costText('1.23'), '1.2300');
    assert.equal(costText(mul('-1', '0')), '0.0000');
  });

  it('超位宽 fail-fast（呼应契约 DTO 护栏）', () => {
    assert.throws(() => moneyText('99999999999.99'), MoneyError);
    assert.throws(() => costText('999999.99995'), MoneyError);
  });
});

describe('toCents / fromCents 整数分桥（FIFO 例外，唯一 number 出口）', () => {  it('基本换算与往返一致', () => {
    assert.equal(toCents('19.99'), 1999);
    assert.equal(toCents('0.1'), 10);
    assert.equal(toCents('0'), 0);
    assert.equal(fromCents(1999).toFixed(2), '19.99');
    assert.equal(fromCents(toCents('1234.56')).toFixed(2), '1234.56');
  });

  it('half-up 归一后换算：2.675 → 268 分', () => {
    assert.equal(toCents('2.675'), 268);
  });

  it('负值与 -0', () => {
    assert.equal(toCents('-5.05'), -505);
    assert.equal(fromCents(0).toFixed(2), '0.00');
    assert.equal(fromCents(0).isNegative(), false);
  });

  it('非法输入抛 MoneyError', () => {
    assert.throws(() => fromCents(1.5), MoneyError);
    assert.throws(() => fromCents(Number.MAX_SAFE_INTEGER + 1), MoneyError);
  });
});

describe('落库出口小数位护栏 moneyTextStrict / costTextStrict（2026-10-22 审计）', () => {
  // 背景：guard2/guard4 只查量级，`add('1.2345','0')` 这种 4 位小数能一路静默通过，
  // 最后交给 Postgres 的 decimal(12,2) **静默四舍五入**——内存算出的值和真正落库的值
  // 已经不是同一个数，且账面上看不出任何异常。Strict 出口把这种不一致变成显式错误。
  it('已取整的值正常通过（与 moneyText 同值）', () => {
    assert.equal(moneyTextStrict('12.34'), '12.34');
    assert.equal(moneyTextStrict('100'), '100.00');
    assert.equal(moneyTextStrict('0.01'), '0.01');
    assert.equal(moneyTextStrict(round2('1.005')), '1.01');
    assert.equal(costTextStrict('1.2345'), '1.2345');
  });

  it('未取整的 Decimal 直接落库被拒（这就是要防的静默舍入）', () => {
    // Decimal 入参才能越过 dec() 的形态预检（字符串最多 4 位小数）
    assert.throws(() => moneyTextStrict(new MoneyDecimal('1.2345')), /小数位过多/);
    assert.throws(() => costTextStrict(new MoneyDecimal('1.23456')), /小数位过多/);
    // 真实场景：mul 结果未取整就想落库
    assert.throws(() => moneyTextStrict(mul('1.005', '1')), /小数位过多/);
  });

  it('先 round2 再 Strict 是正确用法（失败信息足以定位）', () => {
    assert.equal(moneyTextStrict(round2(mul('1.005', '1'))), '1.01');
    try {
      moneyTextStrict(new MoneyDecimal('1.2345'));
      assert.fail('应当抛错');
    } catch (e) {
      assert.ok(e instanceof MoneyError);
      assert.match((e as MoneyError).message, /实际 4 位/);
      assert.match((e as MoneyError).message, /1\.2345/); // 带出具体值
    }
  });

  it('范围护栏仍在（Strict 不放松量级校验）', () => {
    assert.throws(() => moneyTextStrict('99999999999.99'), /超出允许范围/);
    assert.throws(() => costTextStrict('9999999.9999'), /超出允许范围/);
  });

  it('moneyText 保持不变（中间值与宽容语义不受影响）', () => {
    assert.equal(moneyText('1.2345'), '1.23'); // 仍静默 round2（4 位是合法形态输入上限）
    assert.equal(costText('1.2345'), '1.2345'); // 4 位成本原样
    // 5 位小数在 dec() 形态预检就被拒（比出口护栏更早）——这是正确行为，不是回归
    assert.throws(() => costText('1.23456'), MoneyError);
  });
});

describe('describe() 对 Decimal 实例带出具体值（2026-10-22 审计）', () => {
  // 原来走 Object.prototype.toString 拿到 "[object Decimal]"——错误信息里最需要的就是那个值
  // 注：engine.describe 在测试里以 describeInput 别名导入，避免与本文件 node:test 的 describe 撞名
  it('Decimal 实例输出 Decimal(<值>)', () => {
    assert.equal(describeInput(new Decimal('12.34')), 'Decimal(12.34)');
    assert.equal(describeInput(new MoneyDecimal('9.87')), 'Decimal(9.87)');
  });

  it('外部低精度 Decimal 同样带值', () => {
    const Low = Decimal.clone({ precision: 20 });
    assert.equal(describeInput(new Low('1.23')), 'Decimal(1.23)');
  });

  it('非 Decimal 输入保持原有语义', () => {
    assert.equal(describeInput('12.34'), '12.34');
    assert.equal(describeInput(0), '0');
    assert.equal(describeInput(undefined), 'undefined');
    assert.equal(describeInput(null), 'null');
    assert.equal(describeInput({}), '[object Object]');
  });
});
