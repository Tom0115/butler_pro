import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sleep, unavailableRetryWait, UNAVAILABLE_RETRY_MAX_WAIT_MS } from './retry';

// 「系统繁忙」自动重试的取舍（2026-11-03）：
// 服务端建议 retryAfterMs=5000，但前端只等 1.2s——用户对着 spinner 等 5s 不如快速失败并说清楚；
// 连续两次拿不到连接是容量问题，重试只会加剧排队，所以只试一次。

describe('unavailableRetryWait', () => {
  it('首次遇到「系统繁忙」→ 按服务端建议等待，但不超过 1.2s 上限', () => {
    assert.equal(unavailableRetryWait({ retryAfterMs: 5_000 }, false), UNAVAILABLE_RETRY_MAX_WAIT_MS);
    assert.equal(unavailableRetryWait({ retryAfterMs: 800 }, false), 800);
  });

  it('服务端没给（或给了非数字）retryAfterMs → 用默认 250ms，不是无限等也不是 0（0 会让重试风暴）', () => {
    assert.equal(unavailableRetryWait(undefined, false), 250);
    assert.equal(unavailableRetryWait({}, false), 250);
    assert.equal(unavailableRetryWait({ retryAfterMs: 'soon' }, false), 250);
    assert.equal(unavailableRetryWait({ retryAfterMs: 0 }, false), 250);
    assert.equal(unavailableRetryWait({ retryAfterMs: -5 }, false), 250);
  });

  it('已经重试过一次 → 不再重试（返回 null，交给调用方呈现失败）', () => {
    assert.equal(unavailableRetryWait({ retryAfterMs: 5000 }, true), null);
    assert.equal(unavailableRetryWait(undefined, true), null);
  });

  it('字符串数字也接受（服务端 details 经过 JSON 传输，类型可能漂移）', () => {
    assert.equal(unavailableRetryWait({ retryAfterMs: '600' }, false), 600);
  });
});

describe('sleep', () => {
  it('等待指定毫秒后 resolve（不早于指定时间）', async () => {
    const startedAt = Date.now();
    await sleep(30);
    assert.ok(Date.now() - startedAt >= 25, 'setTimeout 可能略早触发，留 5ms 余量');
  });
});
