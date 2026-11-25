import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { disabledMessage } from './disabled-message.js';

describe('disabledMessage（档案停用文案单源）', () => {
  it('label 同时进引号前与「…管理」，名称用「」包裹', () => {
    assert.equal(disabledMessage('品牌', '正泰'), '品牌「正泰」已停用，请先在品牌管理中启用后再使用');
  });

  it('单位 / 客户走同一模板，不因域漂移', () => {
    assert.equal(disabledMessage('单位', '箱'), '单位「箱」已停用，请先在单位管理中启用后再使用');
    assert.equal(disabledMessage('客户', '张三'), '客户「张三」已停用，请先在客户管理中启用后再使用');
  });
});
