import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR } from '@butler/api-contracts';
import {
  TRANSPORT_ERROR_CODES,
  businessError,
  transportError,
} from './error';
import {
  READ_NETWORK_RETRY_WAIT_MS,
  UNAVAILABLE_RETRY_DEFAULT_WAIT_MS,
  UNAVAILABLE_RETRY_MAX_WAIT_MS,
  decideRetry,
  unavailableRetryWait,
} from './retry';

const baseState = { readOnly: false, retriedUnavailable: false, retriedNetwork: false };

describe('api/retry', () => {
  it('SYSTEM_UNAVAILABLE 只重试一次并限制等待上限', () => {
    const error = businessError(ERR.SYSTEM.UNAVAILABLE, '系统繁忙', { retryAfterMs: 5000 });
    assert.deepEqual(decideRetry(error, baseState), {
      retry: true,
      waitMs: UNAVAILABLE_RETRY_MAX_WAIT_MS,
      cause: 'unavailable',
    });
    assert.deepEqual(decideRetry(error, { ...baseState, retriedUnavailable: true }), {
      retry: false,
    });
  });

  it('读请求纯网络失败重试一次，写请求不重试', () => {
    const network = transportError(TRANSPORT_ERROR_CODES.NETWORK, '网络异常');
    assert.deepEqual(decideRetry(network, { ...baseState, readOnly: true }), {
      retry: true,
      waitMs: READ_NETWORK_RETRY_WAIT_MS,
      cause: 'network',
    });
    assert.deepEqual(decideRetry(network, baseState), { retry: false });
    assert.deepEqual(
      decideRetry(network, { ...baseState, readOnly: true, retriedNetwork: true }),
      { retry: false },
    );
  });

  it('超时、业务错误与契约错误都不重试', () => {
    assert.deepEqual(
      decideRetry(transportError(TRANSPORT_ERROR_CODES.TIMEOUT, '超时'), {
        ...baseState,
        readOnly: true,
      }),
      { retry: false },
    );
    assert.deepEqual(
      decideRetry(businessError(ERR.VALIDATION.FAILED, '校验失败'), {
        ...baseState,
        readOnly: true,
      }),
      { retry: false },
    );
  });

  it('unavailableRetryWait 处理缺失、非法与已重试', () => {
    assert.equal(unavailableRetryWait(undefined, false), UNAVAILABLE_RETRY_DEFAULT_WAIT_MS);
    assert.equal(unavailableRetryWait({ retryAfterMs: 'bad' }, false), UNAVAILABLE_RETRY_DEFAULT_WAIT_MS);
    assert.equal(unavailableRetryWait({ retryAfterMs: 300 }, false), 300);
    assert.equal(unavailableRetryWait({ retryAfterMs: 300 }, true), null);
  });
});
