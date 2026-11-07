import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { EventEmitter } from 'node:events';
import { httpMetricsMiddleware, routeLabelOf } from './http-metrics.middleware.js';
import { metrics } from './metrics.js';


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


function sampleValue(text: string, name: string, labels: Record<string, string>): number | null {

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

    assert.equal(routeLabelOf(makeReq({ path: '/whatever/999' }), 404), 'not_found');


    assert.equal(routeLabelOf(makeReq({ path: '/api/product/import' }), 413), 'no_route');
    assert.equal(routeLabelOf(makeReq({ path: '/api/sale/create' }), 400), 'no_route');
  });
});
