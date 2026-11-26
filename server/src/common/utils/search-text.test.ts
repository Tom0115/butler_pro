import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBrandSearchText,
  buildCustomerSearchText,
  buildItemSearchText,
  buildSearchForms,
  buildSearchText,
  parseKeywordQuery,
  planKeyword,
  splitAliasText,
  splitKeywords,
  unitNeedles,
} from './search-text.js';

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

  it('别名进入聚合字段；品牌不进（方案 A：品牌检索在 brands.search_text）', () => {
    const st = buildSearchText({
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
    const st = buildSearchText({ name: 'ZT 农心白罐', code: '1004' });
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
    const st = buildSearchText({ name: 'K-1型开关', code: 'K-1' });
    assert.ok(st.includes('k-1型开关'), 'raw：保符号，可被 `k-1` 子串命中');
    assert.ok(st.includes('k1型开关'), 'compact：连写，可被 `k1` 命中');
    assert.ok(st.includes('k') && st.includes('1'), '分词形态仍在（兜写法差异）');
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

describe('buildCustomerSearchText（客户检索令牌：名称 + 联系人 + 电话）', () => {
  it('名称/联系人/电话都生成 原词 + 紧排 + 拼音', () => {
    const st = buildCustomerSearchText({ name: '中泰建材', contact: '张三', phone: '0571-8888' });
    assert.ok(st.includes('中泰建材'), '名称原词');
    assert.ok(st.includes('zhongtaijiancai'), '名称全拼');
    assert.ok(st.includes('ztjc'), '名称首字母');
    assert.ok(st.includes('张三'), '联系人原词');
    assert.ok(st.includes('zhangsan'), '联系人全拼');
    assert.ok(st.includes('zs'), '联系人首字母');
    assert.ok(st.includes('0571-8888'), '电话原词');
    assert.ok(st.includes('05718888'), '电话紧排');
  });

  it('联系人与电话缺失也正常，只出名称形态', () => {
    assert.equal(buildCustomerSearchText({ name: 'CHINT', contact: null }), 'chint');
  });

  it('只有电话时也进令牌', () => {
    assert.ok(buildCustomerSearchText({ name: '甲', phone: '13900001111' }).includes('13900001111'));
  });
});

describe('buildSearchForms（三形态：raw 保符号 / compact 连写 / words 分词）', () => {
  it('K-1型开关：raw 保横线、compact 连写、words 拆开', () => {
    const f = buildSearchForms('K-1型开关');
    assert.equal(f.raw, 'k-1型开关');
    assert.equal(f.compact, 'k1型开关');
    assert.ok(f.words.join(' ').includes('1型开关'), '分词形态把符号变空格');
    assert.ok(f.words.join(' ').includes('xingkaiguan'), '拼音仍在 words 里');
  });

  it('全角括号折半角后 raw 一致；【】只在 compact 里被吃掉', () => {
    assert.equal(buildSearchForms('可乐（大瓶）').raw, '可乐(大瓶)');
    assert.equal(buildSearchForms('可乐【大瓶】').compact, '可乐大瓶');
    assert.equal(buildSearchForms('  A  B  ').raw, 'a b', '内部空白压成一个');
  });

  it('initials 模式不出全拼（行级快照口径）', () => {
    const f = buildSearchForms('断路器', 'initials');
    assert.ok(f.words.includes('dlq'));
    assert.ok(!f.words.includes('duanluqi'));
  });
});

describe('parseKeywordQuery（两阶段搜索的输入侧）', () => {
  it('k-1 是一段：raw 保符号，compact 去掉符号', () => {
    const [p] = parseKeywordQuery('K-1');
    assert.equal(p.raw, 'k-1');
    assert.equal(p.compact, 'k1');
  });

  it('按空白分段（全角空格也算）', () => {
    const ps = parseKeywordQuery('可乐　大瓶');
    assert.equal(ps.length, 2);
    assert.equal(ps[0].raw, '可乐');
    assert.equal(ps[1].raw, '大瓶');
  });

  it('空/纯空白 → 空数组；纯符号段 compact 为空、raw 保留', () => {
    assert.deepEqual(parseKeywordQuery('   '), []);
    const [p] = parseKeywordQuery('!!!');
    assert.equal(p.raw, '!!!');
    assert.equal(p.compact, '');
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

describe('planKeyword / unitNeedles（两阶段口径）', () => {
  it('精确阶段按段、回退阶段按词', () => {
    const plan = planKeyword('K-1 大瓶');
    assert.deepEqual(plan.precise, [
      { raw: 'k-1', compact: 'k1' },
      { raw: '大瓶', compact: '大瓶' },
    ]);
    assert.deepEqual(
      plan.fallback.map((u) => u.raw),
      ['k', '1', '大瓶'],
    );
  });

  it('needle：有 compact 且与 raw 不同才两个，中文段只一个（不漏 id IN 空列表）', () => {
    assert.deepEqual(unitNeedles({ raw: 'k-1', compact: 'k1' }), ['k-1', 'k1']);
    assert.deepEqual(unitNeedles({ raw: '大瓶', compact: '大瓶' }), ['大瓶']);
    assert.deepEqual(unitNeedles({ raw: 'zt', compact: '' }), ['zt']);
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
