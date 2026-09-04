import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  costDtoSchema,
  discountRateSchema,
  isCanonicalMoneyText,
  isMoneyTextInRange,
  isMoneyTextShape,
  MAX_DISCOUNT_RATE,
  moneyDtoSchema,
  moneySchema,
  MIN_DISCOUNT_RATE,
  quantitySchema,
  signedMoneyDtoSchema,
  signedMoneySchema,
} from './money-schema.js';

// 金额/数量 string 模式契约测试（9.10）：
// 输入工厂容差归一（number → 两位文本）；DTO 工厂严格 canonical（固定位数文本，不归一）。
// 改 money-schema 必须带测试：这是全系统金额 wire format 的唯一守门员。

const ok = <T>(schema: { parse: (v: unknown) => T }, v: unknown): T => schema.parse(v);
const bad = (schema: { parse: (v: unknown) => unknown }, v: unknown) =>
  assert.throws(() => schema.parse(v), Error, `应当拒绝: ${String(v)}`);

// 金额文本谓词（isMoneyTextShape / isMoneyTextInRange / isCanonicalMoneyText）：
// schema refine 与 server dec() 形态预检共用的规则唯一实现，改这里必须同时核对两侧行为。
describe('isMoneyTextShape（形态白名单）', () => {
  it('接受合法十进制文本（含符号、1~maxScale 位小数）', () => {
    assert.equal(isMoneyTextShape('12.34', 2), true);
    assert.equal(isMoneyTextShape('-12.3', 2), true);
    assert.equal(isMoneyTextShape('12', 2), true);
    assert.equal(isMoneyTextShape('0.05', 2), true);
    assert.equal(isMoneyTextShape('-1.2345', 4), true);
  });

  it('拒绝非人类可读形态与超小数位', () => {
    assert.equal(isMoneyTextShape('1e3', 2), false);
    assert.equal(isMoneyTextShape('+5', 2), false);
    assert.equal(isMoneyTextShape('.5', 2), false);
    assert.equal(isMoneyTextShape('5.', 2), false);
    assert.equal(isMoneyTextShape(' 12', 2), false);
    assert.equal(isMoneyTextShape('', 2), false);
    assert.equal(isMoneyTextShape('--5', 2), false);
    assert.equal(isMoneyTextShape('1.2345', 2), false); // 超过 maxScale
    assert.equal(isMoneyTextShape(12 as unknown as string, 2), false); // 非字符串
  });
});

describe('isMoneyTextInRange（纯字符串位数规则）', () => {
  it('按位宽判断整数部分位数（去前导零）', () => {
    assert.equal(isMoneyTextInRange('9999999999.99', 2), true); // decimal(12,2) 上限
    assert.equal(isMoneyTextInRange('0000999999999.99', 2), true); // 去前导零后 10 位
    assert.equal(isMoneyTextInRange('10000000000', 2), false); // 11 位必超限
    assert.equal(isMoneyTextInRange('-9999999999.99', 2), true);
    assert.equal(isMoneyTextInRange('999999.9999', 4), true); // decimal(12,4) 上限
    assert.equal(isMoneyTextInRange('1000000', 4), false);
  });
});

describe('isCanonicalMoneyText（固定小数位 + 拒绝 -0 + 值域）', () => {
  it('只接受 canonical 固定位数文本', () => {
    assert.equal(isCanonicalMoneyText('12.30', 2), true);
    assert.equal(isCanonicalMoneyText('12.3', 2), false);
    assert.equal(isCanonicalMoneyText('12', 2), false);
    assert.equal(isCanonicalMoneyText('-3.25', 2), true);
    assert.equal(isCanonicalMoneyText('-0.00', 2), false);
    assert.equal(isCanonicalMoneyText('10000000000.00', 2), false); // 超位宽
    assert.equal(isCanonicalMoneyText('1.2345', 4), true);
    assert.equal(isCanonicalMoneyText('1.234', 4), false);
    assert.equal(isCanonicalMoneyText('-0.0000', 4), false);
  });
});

describe('折扣率范围常量（schema 与 server 共用的单一事实源）', () => {
  it('常量值锁定 0.01–100', () => {
    assert.equal(MIN_DISCOUNT_RATE, 0.01);
    assert.equal(MAX_DISCOUNT_RATE, 100);
  });

  it('discountRateSchema 边界与常量一致', () => {
    assert.equal(ok(discountRateSchema(), MIN_DISCOUNT_RATE), 0.01);
    assert.equal(ok(discountRateSchema(), MAX_DISCOUNT_RATE), 100);
    bad(discountRateSchema(), 0.009);
    bad(discountRateSchema(), 100.01);
  });
});

describe('moneySchema（非负金额输入）', () => {
  it('number 输入归一为两位文本', () => {
    assert.equal(ok(moneySchema(), 12.3), '12.30');
    assert.equal(ok(moneySchema(), 12), '12.00');
    assert.equal(ok(moneySchema(), 0), '0.00');
    assert.equal(ok(moneySchema(), 0.05), '0.05');
    assert.equal(ok(moneySchema(), 1000), '1000.00');
  });

  it('number 特殊值拒绝：NaN/Infinity/超大指数形态（归一零浮点，形态白名单透传拒绝）', () => {
    bad(moneySchema(), Number.NaN);
    bad(moneySchema(), Number.POSITIVE_INFINITY);
    bad(moneySchema(), Number.NEGATIVE_INFINITY);
    bad(moneySchema(), 1e21); // String(v) = "1e+21"，非数字文本形态
    bad(moneySchema(), 1e-7); // "1e-7"，超精度
  });

  it('-0 归一为 0（非负合法，符号不保留）', () => {
    assert.equal(ok(moneySchema(), -0), '0.00');
    assert.equal(ok(signedMoneySchema(), -0), '0.00');
  });

  it('string 输入原样通过（形态合法即可）', () => {
    assert.equal(ok(moneySchema(), '12.3'), '12.3');
    assert.equal(ok(moneySchema(), '6'), '6');
    assert.equal(ok(moneySchema(), '0.05'), '0.05');
  });

  it('拒绝超精度/负数/非法形态', () => {
    bad(moneySchema(), 4.805); // 超精度 number 不静默取整
    bad(moneySchema(), '12.345');
    bad(moneySchema(), -1);
    bad(moneySchema(), '-0.01');
    bad(moneySchema(), '1e3');
    bad(moneySchema(), '+5');
    bad(moneySchema(), '.5');
    bad(moneySchema(), '5.');
    bad(moneySchema(), '');
    bad(moneySchema(), 'abc');
    bad(moneySchema(), null);
    bad(moneySchema(), undefined);
  });

  it('位宽护栏（decimal(12,2) 上限）', () => {
    assert.equal(ok(moneySchema(), '9999999999.99'), '9999999999.99');
    bad(moneySchema(), '10000000000'); // 11 位整数部分必超限
    bad(moneySchema(), '9999999999.991');
  });

  it('值域护栏为纯字符串判断：前导零不误伤', () => {
    assert.equal(ok(moneySchema(), '000000000012.34'), '000000000012.34'); // 值 12.34，合法
    assert.equal(ok(moneySchema(), '0000999999999.99'), '0000999999999.99'); // 去前导零后 10 位，= 上限
    bad(moneySchema(), '000010000000000'); // 去前导零后 11 位，超限
  });
});

describe('signedMoneySchema / quantitySchema（带符号输入）', () => {
  it('接受负数文本', () => {
    assert.equal(ok(signedMoneySchema(), '-5.5'), '-5.5');
    assert.equal(ok(signedMoneySchema(), 5.5), '5.50');
    assert.equal(ok(signedMoneySchema(), '-9999999999.99'), '-9999999999.99');
  });

  it('拒绝超位宽与非法形态', () => {
    bad(signedMoneySchema(), '-10000000000');
    bad(signedMoneySchema(), '--5');
  });

  it('quantitySchema 与 signedMoneySchema 同口径', () => {
    assert.equal(ok(quantitySchema(), '-5.5'), '-5.5');
    assert.equal(ok(quantitySchema(), '0.5'), '0.5');
    bad(quantitySchema(), 'x');
  });
});

describe('discountRateSchema（保持 number）', () => {
  it('接受合法 number 且原样输出', () => {
    assert.equal(ok(discountRateSchema(), 80), 80);
    assert.equal(ok(discountRateSchema(), 100), 100);
    assert.equal(ok(discountRateSchema(), 0.01), 0.01);
    assert.equal(ok(discountRateSchema(), 88.88), 88.88);
  });

  it('拒绝字符串与越界/超精度值', () => {
    bad(discountRateSchema(), '80'); // string 不得混入比率
    bad(discountRateSchema(), 0);
    bad(discountRateSchema(), -5);
    bad(discountRateSchema(), 100.01);
    bad(discountRateSchema(), 33.333);
    bad(discountRateSchema(), Number.NaN); // z.number() 直接拒绝
    bad(discountRateSchema(), 80.001); // 三位小数（String(v) 文本判断，含浮点污染值）
  });
});

describe('moneyDtoSchema（响应：固定两位小数 canonical 文本）', () => {
  it('只接受 canonical 文本', () => {
    assert.equal(ok(moneyDtoSchema(), '12.30'), '12.30');
    assert.equal(ok(moneyDtoSchema(), '0.00'), '0.00');
    assert.equal(ok(moneyDtoSchema(), '9999999999.99'), '9999999999.99');
  });

  it('拒绝非固定两位/number/负数/-0', () => {
    bad(moneyDtoSchema(), '12');
    bad(moneyDtoSchema(), '12.3');
    bad(moneyDtoSchema(), '12.345');
    bad(moneyDtoSchema(), 12.3); // 服务端漏序列化的 number 必须暴露
    bad(moneyDtoSchema(), '-1.00');
    bad(moneyDtoSchema(), '-0.00');
    bad(moneyDtoSchema(), '10000000000.00');
    bad(moneyDtoSchema(), null);
  });
});

describe('signedMoneyDtoSchema（响应：带符号 canonical 文本）', () => {
  it('接受负数 canonical 文本', () => {
    assert.equal(ok(signedMoneyDtoSchema(), '-3.25'), '-3.25');
    assert.equal(ok(signedMoneyDtoSchema(), '-0.01'), '-0.01');
  });

  it('拒绝 -0 与非法形态', () => {
    bad(signedMoneyDtoSchema(), '-0.00');
    bad(signedMoneyDtoSchema(), '-3');
    bad(signedMoneyDtoSchema(), -3.25);
  });
});

describe('costDtoSchema（响应：固定四位小数 canonical 文本）', () => {
  it('只接受四位小数文本', () => {
    assert.equal(ok(costDtoSchema(), '1.2345'), '1.2345');
    assert.equal(ok(costDtoSchema(), '0.0000'), '0.0000');
    assert.equal(ok(costDtoSchema(), '999999.9999'), '999999.9999');
  });

  it('拒绝非四位/超位宽/-0', () => {
    bad(costDtoSchema(), '1.23');
    bad(costDtoSchema(), '1.234');
    bad(costDtoSchema(), '1.23456');
    bad(costDtoSchema(), '-0.0000');
    bad(costDtoSchema(), '1000000.0000');
    bad(costDtoSchema(), 1.2345);
  });
});
