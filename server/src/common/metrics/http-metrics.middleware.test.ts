import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { EventEmitter } from 'node:events';
import { httpMetricsMiddleware, routeLabelOf } from './http-metrics.middleware.js';
import { metrics } from './metrics.js';

/**
 * HTTP 指标中间件单测（2026-10-27 审计补口，P0-1 的回归锁）。
 *
 * 背景（为什么这几条断言值得单独写）：原实现是 rxjs 拦截器，两个漏洞让它**看起来
 * 在工作、实际数据全错**：
 * - 异常路径上拦到的是 200（过滤器还没设状态码）→ 5xx 恒为 0 → 错误率告警永不触发；
 * - Guard 抛的 401/403 与未匹配路由的 404 根本进不了拦截器 → 最该盯的流量不可见。
 * 这些都是"编译通过、类型正确、单测不写就发现不了"的接线错误，因此锁死：
 * 1. finish 时按**最终** statusCode 计数（含 5xx 单独指标）
 * 2. 401/403/404 都计入（中间件在 Guard/过滤器之外）
 * 3. 客户端中途断开（close 且未写完）记 499
 * 4. finish 与 close 都触发时只记一次（否则每次请求翻倍）
 * 5. 标签是路由模板，不是原始 URL
 */
function makeReq(overrides: Partial<Request> & { route?: { path?: string } } = {}) {
  return {
    method: 'POST',
    baseUrl: '/api',
    path: '/sale/create',
    headers: {},
    ...overrides,
  } as unknown as Request;
}

function makeRes() {
  const emitter = new EventEmitter() as unknown as Response & EventEmitter;
  const res = emitter as unknown as Response & {
    writableFinished: boolean;
    statusCode: number;
  };
  res.statusCode = 200;
  res.writableFinished = false;
  return res;
}

function run(
  req: Request,
  res: Response & EventEmitter,
  finish: (res: Response) => void,
): void {
  let nextCalled = false;
  httpMetricsMiddleware(req, res, (() => {
    nextCalled = true;
  }) as NextFunction);
  assert.equal(nextCalled, true, '中间件必须放行（不能拦请求）');
  finish(res);
}

/** 从渲染文本里抠出某条序列的值（避免依赖内部 Map 结构） */
function sampleValue(text: string, name: string, labels: Record<string, string>): number | null {
  // render 内部按 key 字典序排列标签（保证输出稳定），这里必须同序拼接才匹配得上
  const labelPart = Object.entries(labels)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}="${v}"`)
    .join(',');
  const re = new RegExp(
    `^${name}\\{${labelPart.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\} (\\d+)$`,
    'm',
  );
  const m = text.match(re);
  return m ? Number(m[1]) : null;
}

describe('httpMetricsMiddleware（P0-1 回归锁）', () => {
  it('finish 时按最终状态码计数；5xx 单独计数', () => {
    metrics.reset();
    const req = makeReq({ route: { path: '/sale/create' } });
    const res = makeRes();
    res.statusCode = 500;
    res.writableFinished = true;
    run(req, res, (r) => (r as unknown as EventEmitter).emit('finish'));

    const text = metrics.render({});
    const labels = { route: '/api/sale/create', method: 'POST' };
    assert.equal(sampleValue(text, 'http_requests_total', { ...labels, status: '500' }), 1);
    assert.equal(sampleValue(text, 'http_requests_5xx_total', labels), 1);
  });

  it('401/403/404 都进指标（原拦截器根本收不到这些流量）', () => {
    metrics.reset();
    for (const status of [401, 403, 404]) {
      const res = makeRes();
      res.statusCode = status;
      res.writableFinished = true;
      // 404 时 req.route 不存在 → 标签落 not_found
      const req = status === 404 ? makeReq() : makeReq({ route: { path: '/sale/create' } });
      run(req, res, (r) => (r as unknown as EventEmitter).emit('finish'));
    }
    const text = metrics.render({});
    assert.equal(
      sampleValue(text, 'http_requests_total', {
        route: '/api/sale/create',
        method: 'POST',
        status: '401',
      }),
      1,
    );
    assert.equal(
      sampleValue(text, 'http_requests_total', {
        route: '/api/sale/create',
        method: 'POST',
        status: '403',
      }),
      1,
    );
    assert.equal(
      sampleValue(text, 'http_requests_total', {
        route: 'not_found',
        method: 'POST',
        status: '404',
      }),
      1,
    );
    // 401/403 不是 5xx，不能进 5xx 指标（否则错误率告警天天误报）
    assert.equal(sampleValue(text, 'http_requests_5xx_total', { route: '/api/sale/create', method: 'POST' }), null);
  });

  it('客户端中途断开记 499（响应没 finish 也不能从指标消失）', () => {
    metrics.reset();
    const res = makeRes();
    res.statusCode = 200;
    res.writableFinished = false;
    run(makeReq({ route: { path: '/sale/list' } }), res, (r) =>
      (r as unknown as EventEmitter).emit('close'),
    );
    const text = metrics.render({});
    assert.equal(
      sampleValue(text, 'http_requests_total', {
        route: '/api/sale/list',
        method: 'POST',
        status: '499',
      }),
      1,
    );
  });

  it('finish 与 close 都触发时只记一次（否则 QPS 翻倍）', () => {
    metrics.reset();
    const res = makeRes();
    res.statusCode = 200;
    res.writableFinished = true;
    run(makeReq({ route: { path: '/sale/list' } }), res, (r) => {
      const e = r as unknown as EventEmitter;
      e.emit('finish');
      e.emit('close');
    });
    const text = metrics.render({});
    assert.equal(
      sampleValue(text, 'http_requests_total', {
        route: '/api/sale/list',
        method: 'POST',
        status: '200',
      }),
      1,
    );
    assert.equal(
      sampleValue(text, 'http_requests_total', {
        route: '/api/sale/list',
        method: 'POST',
        status: '499',
      }),
      null,
      '已完成响应不能被记成客户端断开',
    );
  });

  it('标签用路由模板而不是原始 URL（防 Prometheus 基数爆炸）', () => {
    const req = makeReq({
      route: { path: '/sale/detail/:id' },
      path: '/sale/detail/12345',
    });
    assert.equal(routeLabelOf(req, 200), '/api/sale/detail/:id');
    // 未匹配路由统一归 not_found，绝不把原始 URL 当标签
    assert.equal(routeLabelOf(makeReq({ path: '/whatever/999' }), 404), 'not_found');
    // 进路由前就被拒（bodyParser 的 413/400）不能混进 not_found，
    // 否则运维会误判成"有人在扫路径"，把"用户提交了超大/畸形请求"这条真实信号淹掉
    assert.equal(routeLabelOf(makeReq({ path: '/api/product/import' }), 413), 'no_route');
    assert.equal(routeLabelOf(makeReq({ path: '/api/sale/create' }), 400), 'no_route');
  });
});
