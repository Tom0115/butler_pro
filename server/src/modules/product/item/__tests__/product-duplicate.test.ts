import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dupKeyOf } from '../product.service.js';
import { normalizeForDup } from '../../../../common/utils/name-dup.js';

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
  it('名称/规格 的空白、全角、大小写差异不产生新键', () => {
    assert.equal(dupKeyOf('农心 辛拉面', '120G', 3), dupKeyOf('农心辛拉面', '120g', 3));
  });

  it('品牌按 id 参与：改名不影响键，换品牌才换键', () => {
    assert.equal(dupKeyOf('农心辛拉面', '120g', 3), dupKeyOf('农心辛拉面', '120g', 3));
    assert.notEqual(dupKeyOf('农心辛拉面', '120g', 3), dupKeyOf('农心辛拉面', '120g', 4));
    assert.notEqual(dupKeyOf('农心辛拉面', '120g', 3), dupKeyOf('农心辛拉面', '120g', null));
  });

  it('规格为空与 null 等价（都是空串段）', () => {
    assert.equal(dupKeyOf('螺丝', '', null), dupKeyOf('螺丝', null, undefined));
  });

  it('分隔符是 \\u0001：名称/规格里带竖线也不会拼串歧义（"a|b"+"c" vs "a"+"b|c"）', () => {
    assert.notEqual(dupKeyOf('a|b', 'c', null), dupKeyOf('a', 'b|c', null));

    assert.equal(dupKeyOf('a\u0001b', null, null), dupKeyOf('ab', null, null));
  });

  it('键里只有品牌 id：品牌改名不换键（改名不需要全表重算）', () => {

    const key = dupKeyOf('辛拉面', '120g', 3);
    assert.equal(key.endsWith('3'), true);
    assert.equal(key.includes('农心'), false);
  });
});
