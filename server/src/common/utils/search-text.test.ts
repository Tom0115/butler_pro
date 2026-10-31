import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildBrandSearchText, buildItemSearchText, buildSearchText, splitAliasText, splitKeywords } from './search-text.js';

/**
 * search_text 生成单测（testing.md 测试分层：纯逻辑不连库）。
 * 验收口径见 M2.md：多关键词搜索 `zt nxb 63` 式碎片（品牌拼音+名称拼音+数字）能命中。
 */
describe('buildSearchText', () => {
  it('汉字生成 原词 + 全拼 + 首字母 三种形态', () => {
    const st = buildSearchText({ name: '农心辛拉面', code: '1001' });
    assert.ok(st.includes('农心辛拉面'), '原词保留');
    assert.ok(st.includes('nongxinxinlamian'), '全拼');
    assert.ok(st.includes('nxxlm'), '首字母');
  });

  it('混合中英数：非汉字原样保留小写（500ml×24/箱）', () => {
    const st = buildSearchText({ name: '康师傅', code: '1002', spec: '500ml×24/箱' });
    assert.ok(st.includes('500ml'), '数字字母原样');
    assert.ok(st.includes('kangshifu'), '名称全拼');
    assert.ok(st.includes('ksf'), '首字母');
  });

  it('别名进入聚合字段；品牌不进（方案 A：品牌检索在 search_token）', () => {
    const st = buildSearchText({
      name: '可乐',
      code: '1003',
      aliases: ['快乐水', '肥宅水'],
    });
    assert.ok(st.includes('kele'));
    assert.ok(st.includes('kls')); // 快乐水首字母
    assert.ok(st.includes('fzs')); // 肥宅水首字母
    assert.doesNotMatch(st, /kekoukele/, '品牌名不进 products.search_text');
  });

  it('统一小写与去符号：空格分隔词形互不粘连', () => {
    const st = buildSearchText({ name: 'ZT 农心白罐', code: '1004' });
    for (const t of st.split(' ')) {
      assert.doesNotMatch(t, /[A-Z]/);
      assert.doesNotMatch(t, /[^\p{Script=Han}a-z0-9]/u);
    }
    assert.ok(st.includes('zt'));
    assert.ok(st.includes('nx'), '农心 → nx');
    assert.ok(st.includes('bg'), '白罐 → bg');
  });

  it('全角字母数字先折半角（2026-10-31）：否则全角行任何关键词都搜不到', () => {
    const st = buildSearchText({ name: 'ＡＢＣ开关', code: 'Ｐ１００１' });
    assert.ok(st.includes('abc'), '全角 ＡＢＣ 折叠成 abc 才进得了白名单');
    assert.ok(st.includes('kaiguan') || st.includes('kg'), '汉字部分不受影响');
    assert.doesNotMatch(st, /[\uFF01-\uFF5E]/, '产物里不该残留全角字母数字');
    assert.doesNotMatch(st, /\u3000/, '全角空格折成半角后被去符号吃掉');
  });
});

describe('buildBrandSearchText（方案 A：品牌检索令牌）', () => {
  it('名称生成 原词 + 全拼 + 首字母，与商品档案同源', () => {
    const st = buildBrandSearchText('可口可乐');
    assert.ok(st.includes('可口可乐'), '原词');
    assert.ok(st.includes('kekoukele'), '全拼');
    assert.ok(st.includes('kkl'), '首字母');
  });

  it('非汉字名原样小写', () => {
    assert.equal(buildBrandSearchText('CHINT'), 'chint');
  });
});

describe('splitKeywords', () => {
  it('空格分词并小写', () => {
    assert.deepEqual(splitKeywords('ZT nxb 63'), ['zt', 'nxb', '63']);
  });

  it('全角空格与多余空白', () => {
    assert.deepEqual(splitKeywords('可乐　  肥宅水'), ['可乐', '肥宅水']);
  });

  it('纯符号输入分词为空', () => {
    assert.deepEqual(splitKeywords('%% __ '), []);
  });

  it('不可见字符（零宽/控制符）被 normalize 消除——搜索天然免疫脏粘贴（与 text-field 字符集对齐）', () => {
    assert.deepEqual(splitKeywords('可\u200B乐\uFEFF 63\u0000'), ['可乐', '63']);
  });
});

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
});

describe('splitAliasText', () => {
  it('逗号分隔（中英文都支持）去空串', () => {
    assert.deepEqual(splitAliasText('快乐水, 肥宅水，'), ['快乐水', '肥宅水']);
    assert.deepEqual(splitAliasText(null), []);
  });
});
