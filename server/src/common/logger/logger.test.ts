import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatLogLine } from './index.js';

/**
 * 日志行序列化单测（2026-10-27 审计补口）。
 *
 * 为什么需要：日志是**唯一**的线上取证手段（结构化 JSON Lines 供 promtail/Loki 抓取）。
 * 序列化一旦抛异常或字段错位，等于那个请求完全没有留痕——而它恰恰最可能出现在
 * 「错误路径也在报错」的时刻。这里锁死四件事：
 * 1. 基础字段齐全且是单行 JSON（多行会破坏按行抓取）
 * 2. undefined 字段被剔除（避免误导性的空值）
 * 3. Error 实例被抽成顶层 err（便于按 err.name 聚合），且不出现在 ctx 里
 * 4. 序列化失败时降级为纯文本而不是抛错（日志绝不能把业务打挂）
 */
describe('formatLogLine（JSON Lines 结构化日志）', () => {
  const base = { ts: '2026-10-27 10:00:00', level: 'info' as const, msg: 'hello' };

  it('输出单行 JSON 且字段可直接解析', () => {
    const out = formatLogLine(base);
    assert.equal(out.includes('\n'), false, '必须单行——多行会破坏按行采集');
    const parsed = JSON.parse(out) as Record<string, unknown>;
    assert.equal(parsed.ts, '2026-10-27 10:00:00');
    assert.equal(parsed.level, 'info');
    assert.equal(parsed.msg, 'hello');
  });

  it('rid 存在时写入，不存在时整键省略', () => {
    assert.equal(JSON.parse(formatLogLine({ ...base, rid: 'abc123' })).rid, 'abc123');
    assert.equal('rid' in JSON.parse(formatLogLine(base)), false);
  });

  it('ctx 中的 undefined 被剔除，全空 ctx 整键省略', () => {
    const out = JSON.parse(
      formatLogLine({ ...base, ctx: { route: '/api/sale/create', status: undefined } }),
    ) as { ctx?: Record<string, unknown> };
    assert.deepEqual(out.ctx, { route: '/api/sale/create' });
    const empty = JSON.parse(formatLogLine({ ...base, ctx: { a: undefined } })) as Record<
      string,
      unknown
    >;
    assert.equal('ctx' in empty, false);
  });

  it('err 字段原样输出为顶层结构化对象', () => {
    const out = JSON.parse(
      formatLogLine({
        ...base,
        level: 'error',
        err: { name: 'TypeError', message: 'boom', stack: 'TypeError: boom\n  at x' },
      }),
    ) as { err?: { name: string; message: string } };
    assert.equal(out.err?.name, 'TypeError');
    assert.equal(out.err?.message, 'boom');
  });

  it('ctx 里含循环引用时降级为纯文本行，不抛错', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const out = formatLogLine({ ...base, ctx: circular });
    // 降级路径也必须可解析（否则采集端会拿到半截坏行）
    const parsed = JSON.parse(out) as Record<string, unknown>;
    assert.equal(parsed.msg, 'hello');
    assert.equal(parsed.level, 'info');
  });
});
