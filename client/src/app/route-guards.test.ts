import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decideAuthAfterProbe,
  decideAuthNavigation,
  type AuthGuardSnapshot,
  type AuthNavigationInput,
} from './route-guards';

const anonymous: AuthGuardSnapshot = {
  token: null,
  sessionState: 'anonymous',
  loggingOut: false,
};

const authenticated: AuthGuardSnapshot = {
  token: 'token',
  sessionState: 'authenticated',
  loggingOut: false,
};

const protectedInput: AuthNavigationInput = {
  isLogin: false,
  fullPath: '/product/brand?page=2',
  redirect: undefined,
};

const loginInput: AuthNavigationInput = {
  isLogin: true,
  fullPath: '/login',
  redirect: '/product/brand',
};

describe('route-guards', () => {
  it('无 token 访问受保护路由跳登录页并保留 redirect', () => {
    assert.deepEqual(decideAuthNavigation(anonymous, protectedInput), {
      kind: 'login',
      redirect: '/product/brand?page=2',
    });
  });

  it('无 token 访问登录页直接放行', () => {
    assert.deepEqual(decideAuthNavigation(anonymous, loginInput), { kind: 'allow' });
  });

  it('会话未确认时先请求会话探针', () => {
    const idle: AuthGuardSnapshot = { token: 'token', sessionState: 'idle', loggingOut: false };
    assert.deepEqual(decideAuthNavigation(idle, protectedInput), { kind: 'probe-session' });
  });

  it('探针完成后按最新快照重新判定', () => {
    const anonymousAfterProbe: AuthGuardSnapshot = {
      token: null,
      sessionState: 'anonymous',
      loggingOut: false,
    };
    assert.deepEqual(decideAuthAfterProbe(anonymousAfterProbe, protectedInput, false), {
      kind: 'login',
      redirect: '/product/brand?page=2',
    });
    assert.deepEqual(decideAuthNavigation(authenticated, protectedInput), { kind: 'allow' });
  });

  it('探针异常的现状语义为直接放行', () => {
    const checking: AuthGuardSnapshot = { token: 'token', sessionState: 'checking', loggingOut: false };
    assert.deepEqual(decideAuthAfterProbe(checking, protectedInput, true), { kind: 'allow' });
  });

  it('已登录访问登录页按 redirect 跳回，非法或缺失则回首页', () => {
    assert.deepEqual(decideAuthNavigation(authenticated, loginInput), {
      kind: 'path',
      path: '/product/brand',
    });
    assert.deepEqual(
      decideAuthNavigation(authenticated, { ...loginInput, redirect: undefined }),
      { kind: 'home' },
    );
    assert.deepEqual(
      decideAuthNavigation(authenticated, { ...loginInput, redirect: 'https://example.com' }),
      { kind: 'home' },
    );
  });

  it('退出登录过程中访问登录页保持原地', () => {
    const loggingOut: AuthGuardSnapshot = { ...authenticated, loggingOut: true };
    assert.deepEqual(decideAuthNavigation(loggingOut, loginInput), { kind: 'allow' });
  });

  it('已登录访问受保护路由直接放行', () => {
    assert.deepEqual(decideAuthNavigation(authenticated, protectedInput), { kind: 'allow' });
  });
});
