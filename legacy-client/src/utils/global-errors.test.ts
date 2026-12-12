import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DUPLICATE_WINDOW_MS,
  GENERIC_ERROR_TEXT,
  STALE_ASSET_TEXT,
  createErrorGuard,
} from './global-errors.js';
import { CHUNK_RELOAD_KEY, type TicketStorage } from './chunk-reload.js';

/** 收集 notify / reload / log 三个出口，便于逐条断言 */
function harness(init: Record<string, string> = {}) {
  const store = new Map(Object.entries(init));
  const storage: TicketStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
  };
  const notified: string[] = [];
  const logged: unknown[] = [];
  let reloads = 0;
  let clock = 1_000_000;
  const guard = createErrorGuard({
    notify: (t) => notified.push(t),
    storage,
    reload: () => void reloads++,
    now: () => clock,
    log: (e) => logged.push(e),
  });
  return {
    guard,
    notified,
    logged,
    store,
    get reloads() {
      return reloads;
    },
    advance(ms: number) {
      clock += ms;
    },
  };
}

const CHUNK_ERR = () =>
  new TypeError('Failed to fetch dynamically imported module: http://localhost/assets/List-x.js');

describe('createErrorGuard.handleChunkError', () => {
  it('首次 chunk 失败：落日志 + 整页重载，不弹提示', () => {
    const h = harness();
    h.guard.handleChunkError(CHUNK_ERR());
    assert.equal(h.reloads, 1);
    assert.deepEqual(h.notified, []);
    assert.equal(h.logged.length, 1);
    assert.equal(h.store.get(CHUNK_RELOAD_KEY), '1000000');
  });

  it('闸门窗口内再失败：不重载，改为提示手动刷新（防刷新死循环）', () => {
    const h = harness({ [CHUNK_RELOAD_KEY]: '999000' });
    h.guard.handleChunkError(CHUNK_ERR());
    assert.equal(h.reloads, 0);
    assert.deepEqual(h.notified, [STALE_ASSET_TEXT]);
  });
});

describe('createErrorGuard.reportUnexpected', () => {
  it('普通异常：落结构化日志 + 弹一句人话', () => {
    const h = harness();
    h.guard.reportUnexpected(new Error('Cannot read properties of undefined'), 'app.errorHandler');
    assert.deepEqual(h.notified, [GENERIC_ERROR_TEXT]);
    assert.equal(h.logged.length, 1);
    const entry = h.logged[0] as { source: string };
    assert.equal(entry.source, 'app.errorHandler');
  });

  it('请求类错误（handled 标记）不重复弹——拦截器已经弹过', () => {
    const h = harness();
    const reqErr = Object.assign(new Error('库存不足'), { handled: true });
    h.guard.reportUnexpected(reqErr, 'unhandledrejection');
    assert.deepEqual(h.notified, []);
    assert.deepEqual(h.logged, []);
  });

  it('泄漏进来的 chunk 失败走重载路径，不弹通用错', () => {
    const h = harness();
    h.guard.reportUnexpected(CHUNK_ERR(), 'unhandledrejection');
    assert.equal(h.reloads, 1);
    assert.deepEqual(h.notified, []);
  });

  it('同一句文案在窗口内只弹一次（渲染循环刷屏防护）', () => {
    const h = harness();
    h.guard.reportUnexpected(new Error('boom'), 'app.errorHandler');
    h.advance(DUPLICATE_WINDOW_MS - 1);
    h.guard.reportUnexpected(new Error('boom2'), 'window.error');
    assert.deepEqual(h.notified, [GENERIC_ERROR_TEXT]);
    // 日志不参与去重：每次异常都要留痕，否则排查时看不见循环次数
    assert.equal(h.logged.length, 2);

    h.advance(DUPLICATE_WINDOW_MS);
    h.guard.reportUnexpected(new Error('boom3'), 'window.error');
    assert.deepEqual(h.notified, [GENERIC_ERROR_TEXT, GENERIC_ERROR_TEXT]);
  });

  it('两种文案互不影响去重（chunk 提示不被通用错挤掉）', () => {
    const h = harness({ [CHUNK_RELOAD_KEY]: '999000' });
    h.guard.reportUnexpected(new Error('boom'), 'app.errorHandler');
    h.guard.handleChunkError(CHUNK_ERR());
    assert.deepEqual(h.notified, [GENERIC_ERROR_TEXT, STALE_ASSET_TEXT]);
  });
});
