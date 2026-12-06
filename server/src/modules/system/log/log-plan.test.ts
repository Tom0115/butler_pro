import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LogListQuery } from '@butler/api-contracts';
import { beijingDayStart, beijingNextDayStart } from '../../../common/utils/date.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import {
  LOG_DETAIL_PREVIEW_MAX,
  logListConditions,
  previewDetail,
  toLogDto,
} from './log-plan.js';

describe('previewDetail', () => {
  it('null/undefined → null', () => {
    assert.equal(previewDetail(null), null);
    assert.equal(previewDetail(undefined), null);
  });

  it('短 detail → 两空格缩进 JSON 文本', () => {
    const out = previewDetail({ before: 'enabled', after: 'disabled' });
    assert.equal(out, '{\n  "before": "enabled",\n  "after": "disabled"\n}');
  });

  it('超长 detail 截断并注明原始长度', () => {
    const big = { blob: 'x'.repeat(LOG_DETAIL_PREVIEW_MAX + 500) };
    const out = previewDetail(big)!;
    assert.ok(out.length < JSON.stringify(big, null, 2).length);
    assert.match(out, /详情已截断：原始 \d+ 字符/);
    assert.equal(out.includes('\n…（详情已截断'), true);
  });
});

describe('toLogDto', () => {
  const row = {
    id: 9n,
    username: 'admin',
    module: 'system',
    action: 'user_toggle_status',
    targetDesc: '用户 cashier（收银员）',
    detail: { before: 'enabled', after: 'disabled' },
    createdAt: new Date('2026-12-01T00:00:00Z'),
  };

  it('已知 module/action 出中文标签，wire id 字符串', () => {
    const dto = toLogDto(row);
    assert.equal(dto.id, '9');
    assert.equal(dto.moduleName, '系统');
    assert.equal(dto.actionName, '启用/停用用户');
    assert.match(dto.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('未知 module/action（历史遗留值）回退原样展示', () => {
    const dto = toLogDto({ ...row, module: 'legacy_domain', action: 'legacy_action' });
    assert.equal(dto.moduleName, 'legacy_domain');
    assert.equal(dto.actionName, 'legacy_action');
  });

  it('detail 为 null 的日志行（如重置密码）→ null', () => {
    const dto = toLogDto({ ...row, detail: null });
    assert.equal(dto.detail, null);
  });
});

describe('logListConditions', () => {
  it('module/userId/日期窗按入参拼装', () => {
    const query = {
      page: 1,
      pageSize: 20,
      module: 'system',
      userId: '7',
      startDate: '2026-12-01',
      endDate: '2026-12-05',
    } as LogListQuery;
    const conditions = logListConditions(query);
    const texts = conditions.map((c) => c.text).join(' ');
    assert.match(texts, /module = /);
    assert.match(texts, /user_id = /);
    assert.match(texts, /created_at >= /);
    assert.match(texts, /created_at < /);
    const userIdSql = conditions.find((c) => c.text.includes('user_id'))!;
    assert.deepEqual(userIdSql.values, [toDbId('7')]);
    const startSql = conditions.find((c) => c.text.includes('created_at >='))!;
    assert.deepEqual(startSql.values, [beijingDayStart('2026-12-01')]);
    const endSql = conditions.find((c) => c.text.includes('created_at <'))!;
    assert.deepEqual(endSql.values, [beijingNextDayStart('2026-12-05')]);
  });

  it('无入参仅 TRUE 兜底', () => {
    const conditions = logListConditions({ page: 1, pageSize: 20 } as LogListQuery);
    assert.equal(conditions.length, 1);
    assert.equal(conditions[0]!.text, 'TRUE');
  });
});
