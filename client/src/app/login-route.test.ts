import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOGIN_PATH, sanitizeLoginRedirect } from './login-route';

describe('login-route', () => {
  it('接受站内路径并保留查询串', () => {
    assert.equal(sanitizeLoginRedirect('/home'), '/home');
    assert.equal(sanitizeLoginRedirect('/product/brand?page=2&keyword=a'), '/product/brand?page=2&keyword=a');
    assert.equal(sanitizeLoginRedirect('  /sale/list  '), '/sale/list');
  });

  it('拒绝外链、协议相对地址与反斜杠路径', () => {
    assert.equal(sanitizeLoginRedirect('https://example.com'), null);
    assert.equal(sanitizeLoginRedirect('//example.com'), null);
    assert.equal(sanitizeLoginRedirect('/\\example.com'), null);
    assert.equal(sanitizeLoginRedirect('javascript:alert(1)'), null);
  });

  it('拒绝登录页自身与空值', () => {
    assert.equal(sanitizeLoginRedirect(LOGIN_PATH), null);
    assert.equal(sanitizeLoginRedirect('/login?redirect=/home'), null);
    assert.equal(sanitizeLoginRedirect('/login#x'), null);
    assert.equal(sanitizeLoginRedirect(''), null);
    assert.equal(sanitizeLoginRedirect(null), null);
    assert.equal(sanitizeLoginRedirect(undefined), null);
    assert.equal(sanitizeLoginRedirect(['/home']), null);
  });
});
