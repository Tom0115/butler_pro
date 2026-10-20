import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDateTime,
  formatDate,
  parseDate,
  beijingDayStart,
  addDays,
} from './date.js';

// 时区边界单测（testing.md 分层：纯逻辑不连库）。期望值一律以 UTC 绝对时刻书写，
// 断言不读进程时区——本文件在 TZ=Asia/Shanghai 与 TZ=UTC 下双跑结果必须一致
//（坑 72：时区正确性不得依赖进程时区）。

describe('formatDateTime / formatDate（固定东八区渲染）', () => {
  it('UTC 瞬间渲染为东八区墙钟字符串', () => {
    assert.equal(formatDateTime(new Date('2026-10-20T11:22:34.997Z')), '2026-10-20 19:22:34');
    assert.equal(formatDate(new Date('2026-10-20T11:22:34.997Z')), '2026-10-20');
  });

  it('跨日界：UTC 16:00 起已是东八区次日', () => {
    assert.equal(formatDateTime(new Date('2026-10-20T15:59:59Z')), '2026-10-20 23:59:59');
    assert.equal(formatDate(new Date('2026-10-20T16:00:00Z')), '2026-10-21');
  });

  it('年初跨年：UTC 12-31 16:00 → 东八区次年 01-01', () => {
    assert.equal(formatDate(new Date('2026-12-31T16:00:00Z')), '2027-01-01');
  });
});

describe('parseDate（@db.Date 列口径）', () => {
  it('date-only 串 → 该日历日 UTC 零点（与 date 列零点对零点）', () => {
    assert.equal(parseDate('2026-10-20').toISOString(), '2026-10-20T00:00:00.000Z');
  });
});

describe('beijingDayStart（时刻列窗口口径）', () => {
  it('东八区零点瞬间 = 前一日 16:00 UTC（同一瞬间，timestamptz 直存）', () => {
    assert.equal(beijingDayStart('2026-10-21').toISOString(), '2026-10-20T16:00:00.000Z');
  });

  it('与渲染互逆：beijingDayStart 经 formatDateTime 回到当日零点串', () => {
    assert.equal(formatDateTime(beijingDayStart('2026-10-21')), '2026-10-21 00:00:00');
    assert.equal(formatDate(addDays(beijingDayStart('2026-10-21'), 1)), '2026-10-22');
  });
});

describe('addDays（毫秒算术）', () => {
  it('跨月/跨年加减不漂移', () => {
    assert.equal(addDays(parseDate('2026-10-01'), -1).toISOString(), '2026-09-30T00:00:00.000Z');
    assert.equal(addDays(parseDate('2026-12-31'), 1).toISOString(), '2027-01-01T00:00:00.000Z');
  });
});
