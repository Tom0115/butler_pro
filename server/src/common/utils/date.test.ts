import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDateTime,
  formatDate,
  parseDate,
  beijingDayStart,
  beijingNextDayStart,
  addDays,
} from './date.js';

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

  it('formatDate 缺省即当前时刻（东八区）', () => {
    assert.match(formatDate(), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(formatDate(), formatDate(new Date()));
  });
});

describe('parseDate（@db.Date 列口径）', () => {
  it('date-only 串 → 该日历日 UTC 零点（与 date 列零点对零点）', () => {
    assert.equal(parseDate('2026-10-20').toISOString(), '2026-10-20T00:00:00.000Z');
  });
});

describe('日期守卫（字形与日历双关，文案与契约侧一致）', () => {
  const rejects = (fn: (s: string) => Date, s: string, msg?: RegExp) =>
    assert.throws(() => fn(s), msg ?? /日期格式须为 YYYY-MM-DD|日期不存在/, `应当拒绝 ${s}`);

  it('拒绝 2 月 31 日 / 非闰年 2 月 29 日 / 4 月 31 日（报「日期不存在」）', () => {
    for (const s of ['2026-02-31', '2026-02-29', '2026-02-30', '2026-04-31', '2026-06-31']) {
      rejects(parseDate, s, /日期不存在/);
    }
  });

  it('拒绝越界月份与非法日（报「日期不存在」）', () => {
    for (const s of ['2026-13-01', '2026-00-10', '0000-00-00', '2026-10-00']) {
      rejects(parseDate, s, /日期不存在/);
    }
  });

  it('拒绝一切非 YYYY-MM-DD 字形（不再委托 new Date 宽松解析）', () => {
    for (const s of ['abc', '2026/10/20', '2026-1-1', '2026-10-20 ', ' 2026-10-20', '2026-10-20T00:00:00', '2026-10-20T11:22:34', '2026-10-21 00:00:00', '']) {
      rejects(parseDate, s, /日期格式须为 YYYY-MM-DD/);
      rejects(beijingDayStart, s, /日期格式须为 YYYY-MM-DD/);
    }
  });

  it('原宽松解析的静默漂移串现全部拒绝（时区相关返回值 → 显式报错）', () => {
    for (const s of ['2026-10-20T11:22:34', '2026/10/20']) {
      assert.throws(() => parseDate(s), /日期格式须为 YYYY-MM-DD/);
    }
  });

  it('beijingDayStart 同样拒绝不存在的日历日（窗口折算漂一天会让报表看起来有数）', () => {
    for (const s of ['2026-02-31', '2026-02-29', '2026-04-31', '2026-13-01']) {
      rejects(beijingDayStart, s, /日期不存在/);
    }
  });

  it('合法闰日仍然放行（2024-02-29 是真实日期）', () => {
    assert.equal(parseDate('2024-02-29').toISOString(), '2024-02-29T00:00:00.000Z');
    assert.equal(formatDate(beijingDayStart('2024-02-29')), '2024-02-29');
  });
});

describe('beijingDayStart / beijingNextDayStart（时刻列窗口口径）', () => {
  it('东八区零点瞬间 = 前一日 16:00 UTC（同一瞬间，timestamptz 直存）', () => {
    assert.equal(beijingDayStart('2026-10-21').toISOString(), '2026-10-20T16:00:00.000Z');
  });

  it('次日零点 = 当日零点 + 86400000 毫秒（东八区无夏令时）', () => {
    assert.equal(beijingNextDayStart('2026-10-21').toISOString(), '2026-10-21T16:00:00.000Z');
  });

  it('与渲染互逆：beijingDayStart 经 formatDateTime 回到当日零点串', () => {
    assert.equal(formatDateTime(beijingDayStart('2026-10-21')), '2026-10-21 00:00:00');
    assert.equal(formatDate(beijingNextDayStart('2026-10-21')), '2026-10-22');
  });
});

describe('addDays（毫秒算术）', () => {
  it('跨月/跨年加减不漂移', () => {
    assert.equal(addDays(parseDate('2026-10-01'), -1).toISOString(), '2026-09-30T00:00:00.000Z');
    assert.equal(addDays(parseDate('2026-12-31'), 1).toISOString(), '2027-01-01T00:00:00.000Z');
  });
});
