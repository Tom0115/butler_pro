import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildItemSearchText, splitAliasText } from './item-search-text.js';

describe('buildItemSearchText（销售明细行级版：原词+首字母，无全拼）', () => {
  it('标准行：名/码/规格/品牌/别名/单位各出原词与首字母，无全拼', () => {
    const st = buildItemSearchText({
      name: '断路器',
      code: 'P00123',
      spec: 'DZ47-63',
      brandName: '正泰',
      aliases: ['空开'],
      unit: '个',
    });
    assert.ok(st.includes('断路器'), '原词');
    assert.ok(st.includes('dlq'), '断路器首字母');
    assert.ok(st.includes('p00123'), '编码');
    assert.ok(st.includes('dz47') && st.includes('63'), '规格去符号分词（dz47-63 → dz47 63）');
    assert.ok(st.includes('正泰') && st.includes('zt'), '品牌原词+首字母');
    assert.ok(st.includes('kk'), '别名首字母');
    assert.ok(st.includes('个'), '单位');
    assert.doesNotMatch(st, /duanluqi/, '行级不含全拼（全拼由档案路承接）');
  });

  it('自定义行：手打名/规格/单位（品牌词打进名称即可搜）', () => {
    const st = buildItemSearchText({ name: '正泰漏保', spec: '2P 40A', unit: '台' });
    assert.ok(st.includes('正泰漏保') && st.includes('ztlb'), '名称原词+首字母（品牌词在名称里）');
    assert.ok(st.includes('2p') && st.includes('40a'), '规格分词');
    assert.ok(st.includes('台'));
  });

  it('混排行首字母带紧排变体：快打连打 dlq63a 命中（2026-11-28）', () => {
    const st = buildItemSearchText({ name: '断路器 63A', code: 'P00123', unit: '个' });
    assert.ok(st.includes('dlq 63a'), '首字母原态（空界继承建档名）');
    assert.ok(st.includes('dlq63a'), '首字母紧排：连打不再零结果');
  });

  it('词内容白名单（2026-11-29）：规格里的圈号不劈词（首字母档）', () => {
    const st = buildItemSearchText({ name: '福佳白啤', spec: '330ml×24①', unit: '箱' });
    assert.ok(st.split(' ').includes('330ml×24①'), '① 属数字（\\p{N}）不是墙');
    assert.ok(st.includes('330ml 24①'), '分词形态圈号存活');
  });
});

describe('splitAliasText', () => {
  it('逗号分隔（中英文都支持）去空串', () => {
    assert.deepEqual(splitAliasText('快乐水, 肥宅水，'), ['快乐水', '肥宅水']);
    assert.deepEqual(splitAliasText(null), []);
  });
});
