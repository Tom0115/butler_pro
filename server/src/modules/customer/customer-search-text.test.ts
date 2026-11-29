import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildCustomerSearchText } from './customer-search-text.js';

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

  it('词内容白名单（2026-11-29）：①不劈词、韩文存活', () => {
    const st = buildCustomerSearchText({ name: '张三①号', contact: null });
    assert.ok(st.includes('张三①号'), '① 是数字（\\p{N}）不是墙');
    assert.ok(st.includes('zhangsan①hao') && st.includes('zs①h'), '拼音档同步收编 ①');
    assert.equal(st.split(' ').length, 3, 'compact 与 raw 同形去重：张三①号/zhangsan①hao/zs①h');
    const kr = buildCustomerSearchText({ name: '후루루차', contact: null });
    assert.ok(kr.split(' ').includes('후루루차'), '韩文进原词与分词形态');
  });
});
