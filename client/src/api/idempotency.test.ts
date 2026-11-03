import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { newSubmitIntent } from './idempotency.js';

// 幂等键的保鲜期语义（2026-11-03 审计）：键要跨刷新复用，但 TTL 只从「新建意图」起算。
// 此前每次点保存都重写 at，用户只要反复重试就永远用同一把键——服务端一旦判 content-changed /
// unreplayable，这把键在 24h 内不可用，刷新也不换，形成死锁。

const SCOPE = 'product-create';
const STORAGE_KEY = `butler:submit-intent:${SCOPE}`;

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const storage = new MemoryStorage();
const realNow = Date.now;
let now = 1_700_000_000_000;

function advance(ms: number): void {
  now += ms;
}

function rawIntent(): { key: string; at: number } | null {
  const raw = storage.getItem(STORAGE_KEY);
  return raw ? (JSON.parse(raw) as { key: string; at: number }) : null;
}

beforeEach(() => {
  storage.clear();
  now = 1_700_000_000_000;
  Date.now = () => now;
  Object.defineProperty(globalThis, 'sessionStorage', { value: storage, configurable: true });
});

test('首次提交：生成 UUID 并落盘（刷新后仍能取回同一个键）', () => {
  const first = newSubmitIntent(SCOPE);
  assert.match(first.key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.deepEqual(rawIntent(), { key: first.key, at: now });

  // 刷新/重新进页面 = 再调一次：同一个 scope 必须拿回同一个键
  const afterReload = newSubmitIntent(SCOPE);
  assert.equal(afterReload.key, first.key);
});

test('重试不刷新保鲜期：30 分钟从「新建意图」起算，而不是从最后一次点保存起算', () => {
  const first = newSubmitIntent(SCOPE);
  const createdAt = now;

  advance(20 * 60 * 1000);
  const retry = newSubmitIntent(SCOPE);
  assert.equal(retry.key, first.key);
  assert.equal(rawIntent()?.at, createdAt, '重试不得重写 at，否则窗口被无限续期');

  // 超过 TTL：旧意图作废，必须换新键（否则旧键在服务端 24h 内都不可用）
  advance(11 * 60 * 1000);
  const afterExpiry = newSubmitIntent(SCOPE);
  assert.notEqual(afterExpiry.key, first.key);
  assert.deepEqual(rawIntent(), { key: afterExpiry.key, at: now });
});

test('done() 作废本次意图：下一次提交拿新键（成功后的正常路径）', () => {
  const first = newSubmitIntent(SCOPE);
  first.done();
  assert.equal(rawIntent(), null);

  advance(1000);
  const second = newSubmitIntent(SCOPE);
  assert.notEqual(second.key, first.key);
  assert.deepEqual(rawIntent(), { key: second.key, at: now });
});

test('content-changed 的换键路径：done() 后重提拿到的是全新键，且不是旧键', () => {
  const stuck = newSubmitIntent(SCOPE);
  const oldKey = stuck.key;

  // 服务端判「这把键已用于另一次内容不同的提交」→ 调用方 done() + 置空
  stuck.done();
  const fresh = newSubmitIntent(SCOPE);
  assert.notEqual(fresh.key, oldKey);
});

test('存储不可用时退化为纯内存键，不抛错', () => {
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: {
      getItem() {
        throw new Error('quota');
      },
      setItem() {
        throw new Error('quota');
      },
      removeItem() {
        throw new Error('quota');
      },
    },
    configurable: true,
  });
  const intent = newSubmitIntent(SCOPE);
  assert.ok(intent.key);
  assert.doesNotThrow(() => intent.done());
});

after(() => {
  Date.now = realNow;
});
