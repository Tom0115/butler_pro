import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateWindowParams, optionalText, pageParams } from './list-query.js';

test('pageParams: 原样带出分页对', () => {
  assert.deepEqual(pageParams(2, 50), { page: 2, pageSize: 50 });
});

test('dateWindowParams: null / undefined 不产出键（不能产出 dateFrom: undefined 以外的痕迹）', () => {
  assert.deepEqual(dateWindowParams(null), {});
  assert.deepEqual(dateWindowParams(undefined), {});
  assert.equal(Object.keys(dateWindowParams(null)).length, 0);
});

test('dateWindowParams: 完整区间映射成 dateFrom/dateTo', () => {
  assert.deepEqual(dateWindowParams(['2026-01-01', '2026-01-31']), {
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
  });
});

test('dateWindowParams: 只读元组也接受（页面 ref 常是 readonly 视图）', () => {
  const range = ['2026-03-01', '2026-03-31'] as const;
  assert.deepEqual(dateWindowParams(range), { dateFrom: '2026-03-01', dateTo: '2026-03-31' });
});

test('optionalText: 空串 / 纯空白 / null / undefined 全折成 undefined', () => {
  assert.equal(optionalText(''), undefined);
  assert.equal(optionalText('   '), undefined);
  assert.equal(optionalText(null), undefined);
  assert.equal(optionalText(undefined), undefined);
});

test('optionalText: 保留内容并去首尾空白', () => {
  assert.equal(optionalText('  XS2026  '), 'XS2026');
  assert.equal(optionalText('客户甲'), '客户甲');
});

test('optionalText: 零字符"0"不被当成空（防 Number/truthy 误判，坑 55 同族）', () => {
  assert.equal(optionalText('0'), '0');
});
