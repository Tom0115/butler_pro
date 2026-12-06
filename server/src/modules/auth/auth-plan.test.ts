import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LOG_ACTIONS } from '@butler/api-contracts';
import {
  LOGIN_AUDIT_REASONS,
  changePasswordLogEntry,
  classifyLoginAttempt,
  loginFailedLogEntry,
  loginLogEntry,
  toUserInfo,
} from './auth-plan.js';

describe('classifyLoginAttempt', () => {
  const row = { id: 7n, username: 'cashier', name: '收银员' };

  it('用户存在、启用且密码有效：ok 并带出用户行', () => {
    assert.deepEqual(classifyLoginAttempt({ user: row, enabled: true, passwordValid: true }), {
      kind: 'ok',
      user: row,
    });
  });

  it('用户存在但密码无效或停用：badCredentials + 停用档原因', () => {
    const d = classifyLoginAttempt({ user: row, enabled: true, passwordValid: false });
    assert.equal(d.kind, 'badCredentials');
    assert.equal(
      d.kind === 'badCredentials' ? d.auditReason : '',
      LOGIN_AUDIT_REASONS.passwordOrDisabled,
    );
    const d2 = classifyLoginAttempt({ user: row, enabled: false, passwordValid: true });
    assert.equal(
      d2.kind === 'badCredentials' ? d2.auditReason : '',
      LOGIN_AUDIT_REASONS.passwordOrDisabled,
    );
  });

  it('用户不存在：badCredentials + 用户不存在档原因', () => {
    const d = classifyLoginAttempt<{ id: bigint }>({
      user: null,
      enabled: false,
      passwordValid: false,
    });
    assert.equal(d.kind, 'badCredentials');
    assert.equal(
      d.kind === 'badCredentials' ? d.auditReason : '',
      LOGIN_AUDIT_REASONS.userMissing,
    );
  });

  it('对外文案与审计分档解耦：两档原因都不进对外错误', () => {
    assert.notEqual(LOGIN_AUDIT_REASONS.userMissing, '用户名或密码错误');
    assert.notEqual(LOGIN_AUDIT_REASONS.passwordOrDisabled, '用户名或密码错误');
  });
});

describe('审计 builder', () => {
  it('login 无 detail：成功登录不留多余键', () => {
    const e = loginLogEntry({ id: 1n, username: 'admin' });
    assert.equal(e.action, LOG_ACTIONS.LOGIN);
    assert.equal(e.detail, undefined);
    assert.equal(e.userId, 1n);
  });

  it('login_failed 带 reason 分档 detail 与可空 userId', () => {
    const e = loginFailedLogEntry('ghost', null, LOGIN_AUDIT_REASONS.userMissing);
    assert.equal(e.action, LOG_ACTIONS.LOGIN_FAILED);
    assert.equal(e.userId, null);
    assert.deepEqual(e.detail, { reason: LOGIN_AUDIT_REASONS.userMissing });
  });

  it('change_password 带 targetId 与 targetDesc', () => {
    const e = changePasswordLogEntry({ id: 3n, username: 'cashier' });
    assert.equal(e.action, LOG_ACTIONS.CHANGE_PASSWORD);
    assert.equal(e.targetId, 3n);
    assert.equal(e.targetDesc, '用户 cashier');
  });

  it('凭据材料零落盘：全部 builder 输出不含口令类键', () => {
    const entries = [
      loginLogEntry({ id: 1n, username: 'admin' }),
      loginFailedLogEntry('admin', 1n, LOGIN_AUDIT_REASONS.passwordOrDisabled),
      changePasswordLogEntry({ id: 1n, username: 'admin' }),
    ];
    for (const e of entries) {
      const keys = Object.keys(e);
      assert.equal(keys.some((k) => k.toLowerCase().includes('password')), false);
    }
  });
});

describe('toUserInfo', () => {
  it('bigint id 转 wire 字符串', () => {
    assert.deepEqual(toUserInfo({ id: 5n, username: 'a', name: 'A' }), {
      id: '5',
      username: 'a',
      name: 'A',
    });
  });
});
