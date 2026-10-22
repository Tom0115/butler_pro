import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { metrics } from './metrics.js';

/**
 * 指标注册表（2026-10-22 审计补可观测性）。
 * 重点是**输出格式必须符合 Prometheus exposition format**——格式错抓取端直接拒收，
 * 而这类错误在本地"看起来只是一段文本"，很容易带病上线。
 */
describe('metrics 注册表', () => {
  beforeEach(() => metrics.reset());

  it('计数器：按标签分组累加', () => {
    metrics.inc('http_requests_total', { route: '/api/sale/create', method: 'POST', status: '200' });
    metrics.inc('http_requests_total', { route: '/api/sale/create', method: 'POST', status: '200' });
    metrics.inc('http_requests_total', { route: '/api/sale/create', method: 'POST', status: '500' });
    const out = metrics.render();
    assert.match(out, /# TYPE http_requests_total counter/);
    assert.match(out, /http_requests_total\{method="POST",route="\/api\/sale\/create",status="200"\} 2/);
    assert.match(out, /http_requests_total\{method="POST",route="\/api\/sale\/create",status="500"\} 1/);
  });

  it('直方图：累计桶语义（le）+ sum + count', () => {
    metrics.observe('http_request_duration_ms', 30, { route: '/x' });
    metrics.observe('http_request_duration_ms', 800, { route: '/x' });
    const out = metrics.render();
    assert.match(out, /# TYPE http_request_duration_ms histogram/);
    // 30ms 落在 le=50 桶内；两个请求都 <= +Inf
    assert.match(out, /http_request_duration_ms_bucket\{route="\/x",le="50"\} 1/);
    assert.match(out, /http_request_duration_ms_bucket\{route="\/x",le="10000"\} 2/);
    assert.match(out, /http_request_duration_ms_bucket\{route="\/x",le="\+Inf"\} 2/);
    assert.match(out, /http_request_duration_ms_count\{route="\/x"\} 2/);
    assert.match(out, /http_request_duration_ms_sum\{route="\/x"\} 830/);
  });

  it('标签顺序稳定（同义标签不会裂成两条序列）', () => {
    metrics.inc('c', { a: '1', b: '2' });
    metrics.inc('c', { b: '2', a: '1' }); // 键序不同但语义相同
    const out = metrics.render();
    const lines = out.split('\n').filter((l) => l.startsWith('c{'));
    assert.equal(lines.length, 1, '应合并为一条序列');
    assert.match(lines[0]!, /\} 2/);
  });

  it('标签值里的引号/换行被清洗（否则会破坏 exposition 语法）', () => {
    metrics.inc('c', { route: 'a"b\nc' });
    const out = metrics.render();
    const line = out.split('\n').find((l) => l.startsWith('c{'))!;
    assert.equal(line.includes('\n'), false);
    // 引号被替换为下划线，不会提前闭合标签值
    assert.match(line, /route="a_b_c"/);
  });

  it('gauge 采集时传入并带 TYPE 声明', () => {
    const out = metrics.render({ process_uptime_seconds: 123, butler_db_pool_total: 10 });
    assert.match(out, /# TYPE process_uptime_seconds gauge/);
    assert.match(out, /process_uptime_seconds 123/);
    assert.match(out, /butler_db_pool_total 10/);
  });

  it('空注册表也能安全渲染（不能抛）', () => {
    const out = metrics.render();
    assert.equal(typeof out, 'string');
  });

  it('每类指标只出现一次 TYPE 声明（重复声明会被 Prometheus 拒绝）', () => {
    metrics.inc('c', { a: '1' });
    metrics.inc('c', { a: '2' });
    const out = metrics.render();
    const types = out.split('\n').filter((l) => l === '# TYPE c counter');
    assert.equal(types.length, 1);
  });
});
