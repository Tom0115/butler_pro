import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { z } from 'zod';
import { dateString } from '../core/endpoint.js';

// 日历日入参契约测试：dateString 必须同时约束「字形」与「日历存在性」。
// 背景（2026-10-21 审计）：只校验字形时，'2026-02-31' 会在服务端 new Date() 里宽松
// 进位成 3 月 3 日（静默改日——财务数据看着正常却是错的），在 raw SQL 侧则抛 PG 22008
// 变成 500。两条失败路径都由此用例锚定。

const accepts = (v: string) => dateString.safeParse(v).success;

describe('dateString（日历日入参）', () => {
  it('接受真实存在的日历日', () => {
    for (const s of ['2026-10-21', '2026-01-01', '2026-12-31', '2024-02-29', '2000-02-29']) {
      assert.equal(accepts(s), true, `应接受 ${s}`);
    }
  });

  it('拒绝字形合法但日历不存在的日期（宽松进位会让它静默变成另一天）', () => {
    for (const s of ['2026-02-29', '2026-02-30', '2026-02-31', '2025-02-29', '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31']) {
      assert.equal(accepts(s), false, `应拒绝 ${s}`);
    }
  });

  it('拒绝越界月份/日期与非法串', () => {
    for (const s of ['2026-00-10', '2026-13-01', '0000-00-00', '2026-10-00', '2026-10-32']) {
      assert.equal(accepts(s), false, `应拒绝 ${s}`);
    }
  });

  it('拒绝非 YYYY-MM-DD 形态', () => {
    for (const s of ['abc', '2026-1-1', '2026/10/21', '2026-10-21 ', '2026-10-21T00:00:00Z', '']) {
      assert.equal(accepts(s), false, `应拒绝 ${JSON.stringify(s)}`);
    }
  });

  it('保留 .optional() 语义（查询窗可空）', () => {
    const opt = dateString.optional();
    assert.equal(opt.safeParse(undefined).success, true);
    assert.equal(opt.safeParse('2026-10-21').success, true);
    assert.equal(opt.safeParse('2026-02-31').success, false);
  });

  it('包进 object 后仍可 extend/omit（铁律⑧ 只禁对 ZodEffects 本身调用）', () => {
    // 真实用法：各域 schema 写成 z.object({ saleDate: dateString, ... })，再 .extend()/.omit()。
    // 校验器本身不因此退化——非法日仍被拒绝。
    const obj = z.object({ saleDate: dateString, remark: z.string() });
    assert.equal(obj.extend({ id: z.number() }).safeParse({ saleDate: '2026-10-21', remark: '', id: 1 }).success, true);
    assert.equal(obj.omit({ remark: true }).safeParse({ saleDate: '2026-10-21' }).success, true);
    assert.equal(obj.omit({ remark: true }).safeParse({ saleDate: '2026-02-31' }).success, false);
  });
});
