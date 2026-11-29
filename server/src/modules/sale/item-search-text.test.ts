import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildItemSearchText, splitAliasText } from './item-search-text.js';

describe('buildItemSearchText（行级四形态：与商品同机器，unit 出场 2026-11-29）', () => {
  it('标准行：编码/名称/别名/规格/品牌名逐字段四形态 + 跨字段子串裁剪', () => {
    const st = buildItemSearchText({
      name: '断路器',
      code: 'P00123',
      spec: 'DZ47-63',
      brandName: '正泰',
      aliases: ['空开'],
    });
    assert.deepEqual(st.split(' '), [
      'p00123',
      '断路器',
      'duanluqi',
      'dlq',
      '空开',
      'kongkai',
      'kk',
      'dz47-63',
      'dz4763',
      '正泰',
      'zhengtai',
      'zt',
    ]);
  });

  it('别名是名称子串时整组消失（子串裁剪）', () => {
    const st = buildItemSearchText({ name: '可口可乐', code: 'P1', aliases: ['可乐'] });
    assert.deepEqual(st.split(' ').filter((t) => t === '可乐' || t === 'kele' || t === 'kl'), []);
    assert.ok(st.includes('可口可乐') && st.includes('kekoukele') && st.includes('kkkl'));
  });

  it('自定义行：手打名/规格（无编码/品牌/单位）', () => {
    const st = buildItemSearchText({ name: '肥宅快乐水', spec: '500ml' });
    assert.deepEqual(st.split(' '), ['肥宅快乐水', 'feizhaikuaileshui', 'fzkls', '500ml']);
  });

  it('全拼档上线（initials 退役）：连打与紧排并存，带空界首字母变体不再生成', () => {
    const st = buildItemSearchText({ name: '断路器 63A', code: 'P00123' });
    assert.ok(st.includes('duanluqi63a'), '全拼紧排');
    assert.ok(st.includes('dlq63a'), '首字母紧排');
    assert.ok(!st.includes('dlq 63a'), '带空界展开串退役（2026-11-29）');
    assert.ok(st.includes('断路器 63a'), 'raw 保空格');
  });
});

describe('splitAliasText', () => {
  it('逗号分隔（中英文都支持）去空串', () => {
    assert.deepEqual(splitAliasText('快乐水, 肥宅水，'), ['快乐水', '肥宅水']);
    assert.deepEqual(splitAliasText(null), []);
  });
});
