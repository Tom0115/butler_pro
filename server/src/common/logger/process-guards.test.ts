import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleFatal, installProcessGuards, toError, type FatalKind, type GuardHost } from './process-guards.js';

// 进程级兜底的回归锁（2026-10-27 审计 P2-7）。
//
// 测试刻意不真的崩进程：handleFatal 与 installProcessGuards 都把 exit 抽成参数/注入的
// host，这里用假 host 断言"注册了什么事件""退出码是不是 1"。
// 关键断言是**退出码必须非 0**——只记日志不退出等于把致命错误降级成警告，
// 进程会带着未知状态继续服务（这正是审计时要防的那类"看起来好了"的修复）。

interface Recorded {
  events: FatalKind[];
  listeners: Map<FatalKind, (reason: unknown) => void>;
  exitCodes: number[];
}

function makeHost(): { host: GuardHost; rec: Recorded } {
  const rec: Recorded = { events: [], listeners: new Map(), exitCodes: [] };
  const host: GuardHost = {
    on(event, listener) {
      rec.events.push(event);
      rec.listeners.set(event, listener);
      return host;
    },
    exit(code) {
      rec.exitCodes.push(code);
    },
  };
  return { host, rec };
}

describe('toError', () => {
  it('Error 原样返回（保留栈与名称）', () => {
    const original = new TypeError('炸了');
    assert.equal(toError(original), original);
  });

  it('字符串原因包成 Error 且保留原文', () => {
    const err = toError('连接超时');
    assert.ok(err instanceof Error);
    assert.equal(err.message, '连接超时');
  });

  it('对象原因序列化进 message', () => {
    const err = toError({ code: 'ECONNRESET', port: 5432 });
    assert.ok(err.message.includes('ECONNRESET'));
  });

  it('循环引用对象不抛（降级成 String）', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const err = toError(cyclic);
    assert.ok(err instanceof Error);
    assert.ok(err.message.length > 0);
  });

  it('null / undefined 也能归一成 Error', () => {
    assert.ok(toError(null) instanceof Error);
    assert.ok(toError(undefined) instanceof Error);
  });
});

describe('handleFatal', () => {
  it('uncaughtException 以退出码 1 退出', () => {
    const codes: number[] = [];
    handleFatal('uncaughtException', new Error('boom'), (c) => codes.push(c));
    assert.deepEqual(codes, [1]);
  });

  it('unhandledRejection 以退出码 1 退出', () => {
    const codes: number[] = [];
    handleFatal('unhandledRejection', '只是字符串', (c) => codes.push(c));
    assert.deepEqual(codes, [1]);
  });
});

describe('installProcessGuards', () => {
  it('同时注册两个致命事件', () => {
    const { host, rec } = makeHost();
    installProcessGuards(host);
    assert.deepEqual(rec.events, ['uncaughtException', 'unhandledRejection']);
  });

  it('触发 uncaughtException 监听器会退出且码为 1', () => {
    const { host, rec } = makeHost();
    installProcessGuards(host);
    rec.listeners.get('uncaughtException')?.(new Error('boom'));
    assert.deepEqual(rec.exitCodes, [1]);
  });

  it('触发 unhandledRejection 监听器会退出且码为 1', () => {
    const { host, rec } = makeHost();
    installProcessGuards(host);
    rec.listeners.get('unhandledRejection')?.('裸字符串拒绝');
    assert.deepEqual(rec.exitCodes, [1]);
  });

  it('退出码绝不能是 0（否则容器不会重启、进程带着脏状态继续跑）', () => {
    const { host, rec } = makeHost();
    installProcessGuards(host);
    rec.listeners.get('uncaughtException')?.(new Error('x'));
    rec.listeners.get('unhandledRejection')?.(new Error('y'));
    assert.equal(rec.exitCodes.length, 2);
    assert.ok(rec.exitCodes.every((c) => c !== 0));
  });
});
