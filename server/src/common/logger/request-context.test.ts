import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { requestAls, getRequestId } from './request-context.js';
import { logger } from './index.js';


describe('requestAls / getRequestId', () => {
  it('在 run 的同步上下文内可取到 requestId', () => {
    requestAls.run({ requestId: 'rid-1' }, () => {
      assert.equal(getRequestId(), 'rid-1');
    });
  });

  it('在 run 的异步上下文内（await 之后）仍可取到', async () => {
    await requestAls.run({ requestId: 'rid-async' }, async () => {
      await new Promise((r) => setTimeout(r, 5));
      assert.equal(getRequestId(), 'rid-async');
    });
  });

  it('上下文之外返回 null（不抛）', () => {
    assert.equal(getRequestId(), null);
  });

  it('并发请求的 requestId 互不串（ALS 隔离）', async () => {
    const seen: string[] = [];
    await Promise.all([
      requestAls.run({ requestId: 'A' }, async () => {
        await new Promise((r) => setTimeout(r, 10));
        seen.push(`A:${getRequestId()}`);
      }),
      requestAls.run({ requestId: 'B' }, async () => {
        await new Promise((r) => setTimeout(r, 1));
        seen.push(`B:${getRequestId()}`);
      }),
    ]);
    assert.deepEqual(seen.sort(), ['A:A', 'B:B']);
  });

  it('日志自动带上当前上下文的 rid（贯穿的实现证据）', () => {

    const original = console.log;
    const lines: string[] = [];
    console.log = (line?: unknown) => {
      lines.push(String(line));
    };
    try {
      requestAls.run({ requestId: 'rid-in-log' }, () => {
        logger.info('测试消息', { route: '/api/test' });
      });
    } finally {
      console.log = original;
    }
    assert.equal(lines.length, 1);
    const parsed = JSON.parse(lines[0]!) as { rid?: string; ctx?: { route?: string } };
    assert.equal(parsed.rid, 'rid-in-log');
    assert.equal(parsed.ctx?.route, '/api/test');
  });
});
