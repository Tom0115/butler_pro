import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildProductSearchText } from '../product-search-text.js';

describe('buildProductSearchText', () => {
  it('汉字生成 原词 + 全拼 + 首字母 三种形态', () => {
    const st = buildProductSearchText({ name: '农心辛拉面', code: '1001' });
    assert.ok(st.includes('农心辛拉面'), '原词保留');
    assert.ok(st.includes('nongxinxinlamian'), '全拼');
    assert.ok(st.includes('nxxlm'), '首字母');
  });

  it('混合中英数：非汉字原样保留小写（500ml×24/箱）', () => {
    const st = buildProductSearchText({ name: '康师傅', code: '1002', spec: '500ml×24/箱' });
    assert.ok(st.includes('500ml'), '数字字母原样');
    assert.ok(st.includes('kangshifu'), '名称全拼');
    assert.ok(st.includes('ksf'), '首字母');
  });

  it('别名进入聚合字段；品牌不进（方案 A：品牌检索在 brands.search_text）', () => {
    const st = buildProductSearchText({
      name: '可乐',
      code: '1003',
      aliases: ['快乐水', '肥宅水'],
    });
    assert.ok(st.includes('kele'));
    assert.ok(st.includes('kls'));
    assert.ok(st.includes('fzs'));
    assert.doesNotMatch(st, /kekoukele/, '品牌名不进 products.search_text');
  });

  it('统一小写；raw 形态保符号，分词形态去符号（2026-11-01 三形态）', () => {
    const st = buildProductSearchText({ name: 'ZT 农心白罐', code: '1004' });
    assert.doesNotMatch(st, /[A-Z\uFF01-\uFF5E]/, '产物里不该有大写与全角');
    for (const t of st.split(' ')) {
      assert.doesNotMatch(t, /[A-Z]/, '每个词形都小写');
      assert.doesNotMatch(t, /[\uFF01-\uFF5E]/, '每个词形都无全角');
    }
    assert.ok(st.includes('zt'));
    assert.ok(st.includes('nx'), '农心 → nx');
    assert.ok(st.includes('bg'), '白罐 → bg');
  });

  it('raw / compact 形态进索引：含符号的词条能整段被搜到（K-1）', () => {
    const st = buildProductSearchText({ name: 'K-1型开关', code: 'K-1' });
    assert.ok(st.includes('k-1型开关'), 'raw：保符号，可被 `k-1` 子串命中');
    assert.ok(st.includes('k1型开关'), 'compact：连写，可被 `k1` 命中');
    assert.ok(st.includes('k') && st.includes('1'), '分词形态仍在（兜写法差异）');
  });

  it('混排词拼音紧排变体进词袋：整拼连打能命中（2026-11-28）', () => {
    const st = buildProductSearchText({ name: '可口可乐 330ml', code: 'P1001' });
    assert.ok(st.includes('kekoukele 330ml'), '全拼原态（空界继承建档名）');
    assert.ok(st.includes('kekoukele330ml'), '全拼紧排：`kekoukele330ml` 连打不再零结果');
    assert.ok(st.includes('kkkl330ml'), '首字母紧排：快打连打命中');
  });

  it('全角字母数字先折半角（2026-10-31）：否则全角行任何关键词都搜不到', () => {
    const st = buildProductSearchText({ name: 'ＡＢＣ开关', code: 'Ｐ１００１' });
    assert.ok(st.includes('abc'), '全角 ＡＢＣ 折叠成 abc 才进得了白名单');
    assert.ok(st.includes('kaiguan') || st.includes('kg'), '汉字部分不受影响');
    assert.doesNotMatch(st, /[\uFF01-\uFF5E]/, '产物里不该残留全角字母数字');
    assert.doesNotMatch(st, /\u3000/, '全角空格折成半角后被去符号吃掉');
  });
});
