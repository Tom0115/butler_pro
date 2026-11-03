import assert from 'node:assert/strict';
import test from 'node:test';
import type { RequestError } from './client';
import { notifyFailure } from './failure';

// failure.ts 只对 client.ts 做 type-only import：这里不需要 axios/pinia，纯函数直测
function fakeError(message = '业务失败'): RequestError {
  return { code: 'SOME_CODE', message } as unknown as RequestError;
}

test('没有声明 presentFailure → 走 toast', () => {
  const toasts: string[] = [];
  notifyFailure(undefined, fakeError('服务端说不行'), (m) => toasts.push(m));
  assert.deepEqual(toasts, ['服务端说不行']);
});

test('presenter 返回 true → 已呈现，不再 toast', () => {
  const toasts: string[] = [];
  const seen: RequestError[] = [];
  const err = fakeError();
  notifyFailure(
    {
      presentFailure: (e) => {
        seen.push(e);
        return true;
      },
    },
    err,
    (m) => toasts.push(m),
  );
  assert.deepEqual(toasts, []);
  assert.deepEqual(seen, [err]); // 交给 presenter 的是同一个错误实例（details 不丢）
});

test('presenter 返回 false → 交回 toast（不允许静默失败）', () => {
  const toasts: string[] = [];
  notifyFailure({ presentFailure: () => false }, fakeError('没有分支接管'), (m) => toasts.push(m));
  assert.deepEqual(toasts, ['没有分支接管']);
});

test('presenter 自己抛错 → 仍然 toast，并留一条日志', () => {
  const toasts: string[] = [];
  const errors: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    notifyFailure(
      {
        presentFailure: () => {
          throw new Error('弹窗组件挂了');
        },
      },
      fakeError('呈现逻辑异常的失败'),
      (m) => toasts.push(m),
    );
  } finally {
    console.error = original;
  }
  assert.deepEqual(toasts, ['呈现逻辑异常的失败']);
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]?.[0]), /回落到 toast/);
});
