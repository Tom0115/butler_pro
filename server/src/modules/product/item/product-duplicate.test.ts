import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dupKeyOf, findDuplicates, normalizeForDup } from './product-duplicate.js';

// 建档防重（REQUIREMENTS 3.1 / D5）：规范化与两级判定的唯一口径源——
// duplicateCheck（读端点）与 Excel 导入防重索引都走这里，本文件锁死其行为。

const op = (over: Partial<Parameters<typeof findDuplicates>[1]> = {}) => ({
  name: '农心 辛拉面',
  spec: '120g',
  brandName: '农心',
  ...over,
});

describe('normalizeForDup', () => {
  it('全角转半角、去全部空白、统一小写', () => {
    assert.equal(normalizeForDup('Ａｂｃ　１２３  Ｘ'), 'abc123x');
    assert.equal(normalizeForDup('  农 心 \n 拉 面 '), '农心拉面');
  });

  it('空值归一为空串', () => {
    assert.equal(normalizeForDup(null), '');
    assert.equal(normalizeForDup(undefined), '');
    assert.equal(normalizeForDup(''), '');
  });

  it('剥不可见字符（与 requiredTextField 输入卫生同字符集——存量老数据未清洗，比对侧归一兜底）', () => {
    assert.equal(normalizeForDup('可乐\u200B'), normalizeForDup('可乐'));
    assert.equal(normalizeForDup('可\u2060乐\u0000'), '可乐');
    assert.equal(normalizeForDup('\u202E农心\u202C'), '农心');
  });
});

describe('dupKeyOf', () => {
  it('三键规范化拼接，全角/空白/大小写差异不产生新键', () => {
    assert.equal(
      dupKeyOf('农心 辛拉面', '120G', '农心'),
      dupKeyOf('农心辛拉面', '120g', '农心'),
    );
  });

  it('空规格/空品牌与 null 等价', () => {
    assert.equal(dupKeyOf('可乐', '', ''), dupKeyOf('可乐', null, null));
  });
});

describe('findDuplicates', () => {
  const candidates = [
    { id: 1n, code: '1001', name: '农心辛拉面', spec: '120g', brandName: '农心' },
    { id: 2n, code: '1002', name: '农心 辛拉面', spec: null, brandName: null },
    { id: 3n, code: '1003', name: '康师傅红烧面', spec: '103g', brandName: '康师傅' },
  ];

  it('名称+规格+品牌全同（含全角/空白/大小写差异）→ strong', () => {
    const r = findDuplicates(candidates, op());
    assert.equal(r.level, 'strong');
    assert.deepEqual(r.items.map((i) => i.code), ['1001']);
    assert.equal(r.items[0].id, 1);
  });

  it('仅名称同 → weak（所有同名但非强匹配的候选都列示）', () => {
    const r = findDuplicates(candidates, op({ spec: '500g', brandName: '' }));
    assert.equal(r.level, 'weak');
    assert.deepEqual(r.items.map((i) => i.code), ['1001', '1002']);
  });

  it('名称不同（其余同）→ none', () => {
    const r = findDuplicates(candidates, op({ name: '不存在的面' }));
    assert.equal(r.level, 'none');
    assert.deepEqual(r.items, []);
  });

  it('strong 优先于 weak 同时存在时', () => {
    const r = findDuplicates([...candidates, { id: 4n, code: '1004', name: '农心辛拉面', spec: '120G', brandName: '农心' }], op());
    assert.equal(r.level, 'strong');
    assert.deepEqual(r.items.map((i) => i.code), ['1001', '1004']);
  });

  it('不可见字符不产生新键：存量脏候选 / 脏输入 照判 strong（兜老数据，免迁移）', () => {
    const dirty = [{ id: 5n, code: '1005', name: '农心\u200B辛拉面', spec: '120g', brandName: '农心' }];
    assert.equal(findDuplicates(dirty, op()).level, 'strong');
    assert.equal(findDuplicates(candidates, op({ name: '农心\u200B辛拉面' })).level, 'strong');
  });
});
