import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHUNK_RELOAD_KEY,
  CHUNK_RELOAD_WINDOW_MS,
  isChunkLoadError,
  takeReloadTicket,
  type TicketStorage,
} from './chunk-reload.js';

function fakeStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  const storage: TicketStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
  return { storage, map };
}

describe('isChunkLoadError', () => {
  it('认出三大浏览器对动态 import 失败的原话', () => {
    // 措辞逐字来自真实报错，改名后这里必须跟着改，否则线上白屏会被当业务错吞掉
    assert.equal(
      isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: http://x/a.js')),
      true,
    );
    assert.equal(
      isChunkLoadError(new TypeError('error loading dynamically imported module')),
      true,
    );
    assert.equal(isChunkLoadError(new Error('Importing a module script failed.')), true);
  });

  it('认出 Vite 的 CSS 预载失败与裸字符串形态', () => {
    assert.equal(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css')), true);
    assert.equal(isChunkLoadError('Failed to fetch dynamically imported module'), true);
  });

  it('业务错与空值不误判', () => {
    assert.equal(isChunkLoadError(new Error('库存不足')), false);
    assert.equal(isChunkLoadError({ code: 'SYSTEM_ERROR', message: '网络异常，请检查网络后重试' }), false);
    assert.equal(isChunkLoadError(null), false);
    assert.equal(isChunkLoadError(undefined), false);
    assert.equal(isChunkLoadError(0), false);
  });
});

describe('takeReloadTicket', () => {
  it('首次放行并落时间戳', () => {
    const { storage, map } = fakeStorage();
    assert.equal(takeReloadTicket(storage, 1_000), true);
    assert.equal(map.get(CHUNK_RELOAD_KEY), '1000');
  });

  it('窗口内第二次拒绝（这是防死循环的唯一闸门）', () => {
    const { storage, map } = fakeStorage({ [CHUNK_RELOAD_KEY]: '1000' });
    assert.equal(takeReloadTicket(storage, 1_000 + CHUNK_RELOAD_WINDOW_MS - 1), false);
    // 拒绝时不改写时间戳，否则反复失败的页面会被无限续期
    assert.equal(map.get(CHUNK_RELOAD_KEY), '1000');
  });

  it('超出窗口重新放行', () => {
    const { storage } = fakeStorage({ [CHUNK_RELOAD_KEY]: '1000' });
    assert.equal(takeReloadTicket(storage, 1_000 + CHUNK_RELOAD_WINDOW_MS), true);
  });

  it('记录损坏 / 时钟回拨 / 存储不可用一律放行（宁多刷一次也别困住用户）', () => {
    assert.equal(takeReloadTicket(fakeStorage({ [CHUNK_RELOAD_KEY]: 'oops' }).storage, 5_000), true);
    assert.equal(takeReloadTicket(fakeStorage({ [CHUNK_RELOAD_KEY]: '' }).storage, 5_000), true);
    // now 早于上次记录 = 时钟回拨，delta 为负 → 不能当成"刚刚刷过"
    assert.equal(takeReloadTicket(fakeStorage({ [CHUNK_RELOAD_KEY]: '9000' }).storage, 5_000), true);

    const broken: TicketStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(takeReloadTicket(broken, 5_000), true);
  });

  it('写入失败不影响本次放行', () => {
    const storage: TicketStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(takeReloadTicket(storage, 5_000), true);
  });
});
