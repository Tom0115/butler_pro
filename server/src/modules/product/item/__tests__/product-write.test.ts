import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, STOCK_RANGE_MESSAGE_TEXT, isStockRangeReversed } from '@butler/api-contracts';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { buildProductWriteRow, purchasePriceInput, splitAliasColumn } from '../product-write.js';

const baseInput = {
  code: '2001',
  name: '烟测商品',
  aliases: ['快乐水', '肥宅水'],
  spec: '500ml',
  categoryId: '3',
  brandId: '5',
  unitId: '7',
  salePrice: '12.5',
  minStock: '1',
  maxStock: null,
  status: 'enabled' as const,
  remark: '备注',
};

describe('buildProductWriteRow', () => {
  const data = buildProductWriteRow(baseInput);

  it('字段一一对应：别名拼接、BigInt 直传、金额 canonical 化', () => {
    assert.equal(data.code, '2001');
    assert.equal(data.name, '烟测商品');
    assert.equal(data.aliases, '快乐水,肥宅水');
    assert.equal(data.categoryId, 3n);
    assert.equal(data.brandId, 5n);
    assert.equal(data.spec, '500ml');
    assert.equal(data.unitId, 7n);
    assert.equal(data.salePrice, '12.50');
    assert.equal(data.minStock, '1.00');
    assert.equal(data.maxStock, null);
    assert.equal(data.status, 'enabled');
    assert.equal(data.remark, '备注');
    assert.equal(data.nameNorm, '烟测商品');
    assert.equal(data.specNorm, '500ml');
  });

  it('searchText 随映射重算：名称/别名拼音形态进入聚合字段（品牌不进，方案 A）', () => {
    assert.ok(data.searchText.includes('yanceshangpin'), '名称全拼');
    assert.ok(data.searchText.includes('kls'), '别名首字母');
    assert.ok(data.searchText.includes('2001'), '编码原样');
    assert.doesNotMatch(data.searchText, /kekoukele/, '品牌名不进 searchText');
  });

  it('空别名落 null、无分类/品牌落 null', () => {
    const d = buildProductWriteRow({ ...baseInput, aliases: [], categoryId: null, brandId: null });
    assert.equal(d.aliases, null);
    assert.equal(d.categoryId, null);
    assert.equal(d.brandId, null);
    assert.equal(buildProductWriteRow({ ...baseInput, spec: null }).specNorm, null);
  });

  it('不含建档-only 字段（期初归档/creatorId/成本四件套）', () => {
    assert.ok(!('avgCost' in data));
    assert.ok(!('initialAvgCost' in data));
    assert.ok(!('creatorId' in data));
  });

  it('拒绝负零售价、负库存上下限与上下限颠倒', () => {
    assert.throws(
      () => buildProductWriteRow({ ...baseInput, salePrice: '-1' }),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => buildProductWriteRow({ ...baseInput, minStock: '-0.5' }),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => buildProductWriteRow({ ...baseInput, maxStock: '-1' }),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => buildProductWriteRow({ ...baseInput, minStock: '10', maxStock: '5' }),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage === STOCK_RANGE_MESSAGE_TEXT,
    );
  });
});

describe('splitAliasColumn（别名列往返解析）', () => {
  it('join 后拆回原数组；null 落 []；空段过滤', () => {
    assert.deepEqual(splitAliasColumn('快乐水,肥宅水'), ['快乐水', '肥宅水']);
    assert.deepEqual(splitAliasColumn(buildProductWriteRow(baseInput).aliases), baseInput.aliases);
    assert.deepEqual(splitAliasColumn(null), []);
    assert.deepEqual(splitAliasColumn('a,,b'), ['a', 'b']);
  });

  it('全角逗号是合法别名成分不拆（与 common splitAliasText 的搜索宽松口径分界）', () => {
    assert.deepEqual(splitAliasColumn('电缆，线'), ['电缆，线']);
  });
});

describe('purchasePriceInput（进货价三态，2026-11-02 起无权限门）', () => {
  it('undefined（未传）= 不改动（空对象 = Prisma 不触碰该列）', () => {
    assert.deepEqual(purchasePriceInput(undefined), {});
  });

  it('值 canonical 化，null = 清空，负值拒绝', () => {
    assert.deepEqual(purchasePriceInput('9.9'), { purchasePrice: '9.90' });
    assert.deepEqual(purchasePriceInput(null), { purchasePrice: null });
    assert.throws(
      () => purchasePriceInput('-0.01'),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
  });
});

describe('isStockRangeReversed（契约包库存区间谓词，wire/update/导入三层共用）', () => {
  it('只在两者都存在时比较', () => {
    assert.equal(isStockRangeReversed('5.00', '3.00'), true);
    assert.equal(isStockRangeReversed('3.00', '5.00'), false);
    assert.equal(isStockRangeReversed(undefined, '5.00'), false);
    assert.equal(isStockRangeReversed('5.00', null), false);
  });

  it('数值比较不踩文本形态（12.9 > 12.100）', () => {
    assert.equal(isStockRangeReversed('12.9', '12.100'), true);
    assert.equal(isStockRangeReversed('0.001', '0.01'), false);
  });

  it('相等区间不算颠倒（min === max 合法）', () => {
    assert.equal(isStockRangeReversed('5.00', '5'), false);
  });
});
