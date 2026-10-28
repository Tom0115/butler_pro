import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toProductData, purchasePriceInput, splitAliasColumn } from './product-data.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';

// 商品可编辑字段映射（product-data.ts）：create / update / Excel 导入三处共用——
// 本文件锁死字段组装口径（金额 canonical 化、别名拼接、searchText 重算），防坑⑩式漏改漂移。

const operator = (perms: string[]): JwtUserPayload => ({
  sub: '1',
  username: 'tester',
  name: '测试',
  tokenVersion: 0,
  permissions: perms,
});

const baseInput = {
  code: '2001',
  name: '烟测商品',
  aliases: ['快乐水', '肥宅水'],
  spec: '500ml',
  categoryId: 3,
  brandId: 5,
  brandName: '可口可乐',
  unitId: 7,
  salePrice: '12.5',
  minStock: '1',
  maxStock: null,
  status: 'enabled' as const,
  remark: '备注',
};

describe('toProductData', () => {
  const data = toProductData(baseInput);

  it('字段一一对应：别名拼接、BigInt 直传、金额 canonical 化', () => {
    assert.equal(data.code, '2001');
    assert.equal(data.name, '烟测商品');
    assert.equal(data.aliases, '快乐水,肥宅水');
    assert.equal(data.categoryId, 3);
    assert.equal(data.brandId, 5);
    assert.equal(data.spec, '500ml');
    assert.equal(data.unitId, 7);
    assert.equal(data.salePrice, '12.50');
    assert.equal(data.minStock, '1.00');
    assert.equal(data.maxStock, null);
    assert.equal(data.status, 'enabled');
    assert.equal(data.remark, '备注');
  });

  it('searchText 随映射重算：名称/别名拼音形态进入聚合字段', () => {
    assert.ok(data.searchText.includes('yanceshangpin'), '名称全拼');
    assert.ok(data.searchText.includes('kls'), '别名首字母');
    assert.ok(data.searchText.includes('2001'), '编码原样');
    assert.ok(data.searchText.includes('kekoukele'), '品牌全拼');
  });

  it('空别名落 null、无分类/品牌落 null', () => {
    const d = toProductData({ ...baseInput, aliases: [], categoryId: null, brandId: null, brandName: null });
    assert.equal(d.aliases, null);
    assert.equal(d.categoryId, null);
    assert.equal(d.brandId, null);
  });

  it('不含建档-only 字段（期初归档/creatorId/成本四件套）', () => {
    assert.ok(!('avgCost' in data));
    assert.ok(!('initialAvgCost' in data));
    assert.ok(!('creatorId' in data));
  });
});

describe('splitAliasColumn（别名列往返解析）', () => {
  it('join 后拆回原数组；null 落 []；空段过滤', () => {
    assert.deepEqual(splitAliasColumn('快乐水,肥宅水'), ['快乐水', '肥宅水']);
    assert.deepEqual(splitAliasColumn(toProductData(baseInput).aliases), baseInput.aliases);
    assert.deepEqual(splitAliasColumn(null), []);
    assert.deepEqual(splitAliasColumn('a,,b'), ['a', 'b']);
  });

  it('全角逗号是合法别名成分不拆（与 common splitAliasText 的搜索宽松口径分界）', () => {
    assert.deepEqual(splitAliasColumn('电缆，线'), ['电缆，线']);
  });
});

describe('purchasePriceInput（铁律 12 写侧）', () => {
  const canCost = operator(['product.cost']);
  const noCost = operator(['product.manage']);

  it('无 product.cost 角色：传了也忽略（空对象 = Prisma 不触碰该列）', () => {
    assert.deepEqual(purchasePriceInput('9.90', noCost), {});
  });

  it('undefined（未传）= 不改动', () => {
    assert.deepEqual(purchasePriceInput(undefined, canCost), {});
  });

  it('有权限：值 canonical 化，null = 清空', () => {
    assert.deepEqual(purchasePriceInput('9.9', canCost), { purchasePrice: '9.90' });
    assert.deepEqual(purchasePriceInput(null, canCost), { purchasePrice: null });
  });
});
