// date-window 单测：两种列形态的窗组装边界（随 pnpm test；dateWindow 涉及时区
// 敏感折算，pnpm test:tz 双时区下期望值必须逐字节一致——坑 72 红线）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateColumnWindow, instantDayWindow } from './date-window.js';

test('dateColumnWindow：空窗返回 undefined（两侧全空）', () => {
  assert.equal(dateColumnWindow(), undefined);
  assert.equal(dateColumnWindow(undefined, undefined), undefined);
  assert.equal(dateColumnWindow('', ''), undefined);
});

test('dateColumnWindow：闭区间两侧 = UTC 零点（@db.Date 列语义）', () => {
  const w = dateColumnWindow('2026-01-15', '2026-02-01');
  assert.deepEqual(w, { gte: new Date(Date.UTC(2026, 0, 15)), lte: new Date(Date.UTC(2026, 1, 1)) });
});

test('dateColumnWindow：单边窗只带一侧键', () => {
  assert.deepEqual(dateColumnWindow('2026-01-15'), { gte: new Date(Date.UTC(2026, 0, 15)) });
  assert.deepEqual(dateColumnWindow(undefined, '2026-02-01'), { lte: new Date(Date.UTC(2026, 1, 1)) });
});

test('instantDayWindow：东八区日历日折算 + dateTo 含全天（上界次日零点严格小于）', () => {
  // 2026-01-15 的北京零点 = UTC 前一日 16:00；上界 = 2026-02-02 北京零点
  const w = instantDayWindow('2026-01-15', '2026-02-01');
  assert.deepEqual(w, {
    gte: new Date(Date.UTC(2026, 0, 14, 16)),
    lt: new Date(Date.UTC(2026, 1, 1, 16)),
  });
});

test('instantDayWindow：空窗与单边', () => {
  assert.equal(instantDayWindow(), undefined);
  assert.deepEqual(instantDayWindow(undefined, '2026-02-01'), { lt: new Date(Date.UTC(2026, 1, 1, 16)) });
});
