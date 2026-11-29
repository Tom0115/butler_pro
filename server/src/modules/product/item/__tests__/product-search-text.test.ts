import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildProductSearchText } from '../product-search-text.js';

describe('buildProductSearchText（四形态 + 子串裁剪，2026-11-29）', () => {
  it('汉字字段四形态：raw + compact(同形去重) + 全拼紧排 + 首字母紧排', () => {
    const st = buildProductSearchText({ name: '农心辛拉面', code: '1001' });
    assert.deepEqual(st.split(' '), ['1001', '农心辛拉面', 'nongxinxinlamian', 'nxxlm']);
  });

  it('别名是名称子串时整组 token 消失（子串裁剪）；独立别名保留四形态', () => {
    const st = buildProductSearchText({
      name: '可口可乐',
      code: '1003',
      aliases: ['可乐', '肥宅水'],
    });
    assert.deepEqual(st.split(' '), [
      '1003',
      '可口可乐',
      'kekoukele',
      'kkkl',
      '肥宅水',
      'feizhaishui',
      'fzs',
    ]);
    assert.ok(!st.split(' ').includes('可乐'), '别名组被名称组吃掉');
    assert.ok(!st.split(' ').includes('kele'));
    assert.ok(!st.split(' ').includes('kl'));
  });

  it('混排规格逐形态：raw 保符号、compact 连写、双紧排（符号在展开串里收口掉）', () => {
    const st = buildProductSearchText({ name: '康师傅', code: '1002', spec: '500ml×24/箱' });
    assert.ok(st.includes('500ml×24/箱'), 'raw 保符号');
    assert.ok(st.includes('500ml24箱'), 'compact 去符号连写');
    assert.ok(st.includes('500ml24xiang'), '全拼紧排');
    assert.ok(st.includes('500ml24x'), '首字母紧排');
    assert.ok(st.includes('kangshifu') && st.includes('ksf'));
  });

  it('单字名：全拼保留、单字首字母丢弃（<2 字符噪声护栏）', () => {
    const st = buildProductSearchText({ name: '笔', code: '1005' });
    assert.deepEqual(st.split(' '), ['1005', '笔', 'bi']);
    assert.ok(!st.split(' ').includes('b'));
  });

  it('纯符号名：raw 保留（纯符号关键词靠它命中）；被 raw 包含的 compact 与编码 token 裁剪', () => {
    const st = buildProductSearchText({ name: '！！！1w', code: '!!!' });
    assert.deepEqual(st.split(' '), ['!!!1w']);
  });

  it('混排名带空格：紧排-only（带空界拼音展开退役，2026-11-29）', () => {
    const st = buildProductSearchText({ name: '可口可乐 330ml', code: 'P1001' });
    assert.equal(st, 'p1001 可口可乐 330ml 可口可乐330ml kekoukele330ml kkkl330ml');
    assert.ok(!st.includes('kekoukele 330ml'), '带空界展开串不可达，不再生成');
  });

  it('纯拉丁规格不生成展开（恒等展开不产生）；全角先折半角', () => {
    const st = buildProductSearchText({ name: '雪碧', code: '1006', spec: '330ml' });
    assert.deepEqual(st.split(' ').filter((t) => t === '330ml'), ['330ml']);
    assert.deepEqual(st.split(' '), ['1006', '雪碧', 'xuebi', 'xb', '330ml']);

    const fw = buildProductSearchText({ name: 'ＡＢＣ开关', code: '1004' });
    assert.deepEqual(fw.split(' '), ['1004', 'abc开关', 'abckaiguan', 'abckg']);
    assert.doesNotMatch(fw, /[\uFF01-\uFF5E\u3000]/, '产物里不残留全角');
  });
});
