import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import {
  calendarDayIssue,
  dateStringSchema,
  isValidCalendarDay,
  optionalDateField,
  refineDateWindow,
} from '../core/date-field.js';

// 日历日入参契约测试：dateStringSchema 必须同时约束「字形」与「日历存在性」。
// 背景（2026-10-21 审计）：只校验字形时，'2026-02-31' 会在服务端 new Date() 里宽松
// 进位成 3 月 3 日（静默改日——财务数据看着正常却是错的），在 raw SQL 侧则抛 PG 22008
// 变成 500。两条失败路径都由此用例锚定。

const accepts = (v: string) => dateStringSchema.safeParse(v).success;

const messagesOf = (v: unknown) => {
  const r = dateStringSchema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

test('接受真实存在的日历日', () => {
  for (const s of ['2026-10-21', '2026-01-01', '2026-12-31', '2024-02-29', '2000-02-29']) {
    assert.equal(accepts(s), true, `应接受 ${s}`);
  }
});

test('拒绝字形合法但日历不存在的日期（宽松进位会让它静默变成另一天）', () => {
  for (const s of ['2026-02-29', '2026-02-30', '2026-02-31', '2025-02-29', '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31']) {
    assert.equal(accepts(s), false, `应拒绝 ${s}`);
  }
});

test('拒绝越界月份/日期与非法串', () => {
  for (const s of ['2026-00-10', '2026-13-01', '0000-00-00', '2026-10-00', '2026-10-32']) {
    assert.equal(accepts(s), false, `应拒绝 ${s}`);
  }
});

test('拒绝非 YYYY-MM-DD 形态', () => {
  for (const s of ['abc', '2026-1-1', '2026/10/21', '2026-10-21 ', '2026-10-21T00:00:00Z', '']) {
    assert.equal(accepts(s), false, `应拒绝 ${JSON.stringify(s)}`);
  }
});

test('保留 .optional() 语义（查询窗可空）', () => {
  const opt = dateStringSchema.optional();
  assert.equal(opt.safeParse(undefined).success, true);
  assert.equal(opt.safeParse('2026-10-21').success, true);
  assert.equal(opt.safeParse('2026-02-31').success, false);
});

test('包进 object 后仍可 extend/omit（非法日仍被拒绝）', () => {
  // 真实用法：各域 schema 写成 z.object({ saleDate: dateStringSchema, ... })，再 .extend()/.omit()。
  // 校验器本身不因此退化——非法日仍被拒绝。
  // 注意：坑 ⑧ 说的是「对**含 refinement 的 object schema** 调 omit/pick 会运行期抛错」，
  // 而这里 omit 的接收者是 z.object(...) 本身（dateStringSchema 是它的**字段值**），不是带 refine
  // 的对象，所以安全。此前注释写成「只禁对 ZodEffects 本身调用」是错的——zod v4 的
  // refine 返回的就是 ZodObject（见下方「refine 之后的方法」用例）。
  const obj = z.object({ saleDate: dateStringSchema, remark: z.string() });
  assert.equal(obj.extend({ id: z.number() }).safeParse({ saleDate: '2026-10-21', remark: '', id: 1 }).success, true);
  assert.equal(obj.omit({ remark: true }).safeParse({ saleDate: '2026-10-21' }).success, true);
  assert.equal(obj.omit({ remark: true }).safeParse({ saleDate: '2026-02-31' }).success, false);
});

// 缺陷回归（2026-10-27 审计）：zod v4 链式 check 不短路，.regex 失败后 .refine 仍会跑。
// 若不去掉「字形不对也判日历」，用户会看到「日期格式须为 YYYY-MM-DD；日期不存在」两条
// 互相矛盾的提示。本组用例锁 issue **条数与文案**，避免再次只断言 success===false 而漏掉。
test('字形不合法时只报一条「格式」错，不再附带「日期不存在」', () => {
  for (const s of ['abc', '2026-1-1', '2026/10/21', '2026-10-21T00:00:00Z', '']) {
    const msgs = messagesOf(s);
    assert.equal(msgs.length, 1, `${JSON.stringify(s)} 应只有 1 条 error，实际 ${msgs.length} 条：${msgs.join(' ‖ ')}`);
    assert.match(msgs[0]!, /格式/, `${JSON.stringify(s)} 的提示应指格式`);
    assert.doesNotMatch(msgs[0]!, /不存在/, `${JSON.stringify(s)} 不该报「日期不存在」（字形都没对）`);
  }
});

test('字形合法但日历不存在时只报「日期不存在」一条', () => {
  for (const s of ['2026-02-31', '2026-04-31', '2025-02-29']) {
    const msgs = messagesOf(s);
    assert.equal(msgs.length, 1, `${s} 应只有 1 条 error，实际 ${msgs.length} 条：${msgs.join(' ‖ ')}`);
    assert.equal(msgs[0], '日期不存在');
  }
});

test('0100 年以前的日期字符串被日历判定拒绝 —— 已知限制，记录在此不修', () => {
  // 机制（2026-12-09 复核）：isRealCalendarDay 用 Date.UTC 回代比分量，而 V8/ES 规范把
  // 年份 0–99 映射到 1900+y（Date.UTC(99,0,1) → 1999），分量不等即判「不存在」——
  // 0–99 年被拒是这个引擎怪癖的结果，不是显式设计。业务不会出现公元 99 年的单据，
  // 故不加年份下限分支；此用例把这条限制钉成显式行为，让它可见而不是伪装成"校验很严密"。
  assert.equal(accepts('0099-01-01'), false);
  assert.equal(accepts('0100-01-01'), true);
  assert.equal(isValidCalendarDay('0099-01-01'), false);
  assert.equal(isValidCalendarDay('0100-01-01'), true);
});

test('isValidCalendarDay：字形+日历双门合一谓词（server 三消费点同源）', () => {
  for (const s of ['2026-10-21', '2024-02-29', '2000-02-29']) {
    assert.equal(isValidCalendarDay(s), true, `应放行 ${s}`);
  }
  for (const s of ['2026-02-31', '2026-13-01', '2026/10/21', '2026-1-1', '2026-10-21 ', '', 'abc']) {
    assert.equal(isValidCalendarDay(s), false, `应拒绝 ${JSON.stringify(s)}`);
  }
});

// refineDateWindow 除了顺序校验，还承担「key 拼错就静默失效」的风险。这里锁住三件事：
// 正常顺序通过、反区间被拒且错误挂在 to 端、以及 refine 之后哪些对象方法还能用。
const makeWindow = () =>
  refineDateWindow(
    z.object({ dateFrom: dateStringSchema.optional(), dateTo: dateStringSchema.optional() }),
    'dateFrom',
    'dateTo',
  );

test('反区间被拒绝，且错误挂在结束日期上（前端据此标红框）', () => {
  const r = makeWindow().safeParse({ dateFrom: '2026-10-01', dateTo: '2026-01-01' });
  assert.equal(r.success, false);
  assert.deepEqual(
    r.error!.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    [{ path: 'dateTo', message: '开始日期不能晚于结束日期' }],
  );
});

test('字形不合法时不叠加顺序错（否则会误标另一端）', () => {
  // 'zzz' > '2026-01-01' 字典序成立，若照比会把「不能晚于」挂到没填错的 dateTo 上
  const r = makeWindow().safeParse({ dateFrom: 'zzz', dateTo: '2026-01-01' });
  assert.equal(r.success, false);
  const fields = r.error!.issues.map((i) => i.path.join('.'));
  assert.ok(!fields.includes('dateTo'), `不该报 dateTo 的错，实际：${fields.join(',')}`);
});

test('单端缺省视为无窗口（通过）', () => {
  assert.equal(makeWindow().safeParse({ dateFrom: '2026-10-01' }).success, true);
  assert.equal(makeWindow().safeParse({}).success, true);
});

test('refine 之后：加新键的 extend / safeExtend 可用且 refine 仍生效', () => {
  const w = makeWindow();
  const extended = w.extend({ keyword: z.string().optional() });
  assert.equal(extended.safeParse({ dateFrom: '2026-10-01', dateTo: '2026-01-01' }).success, false,
    'extend 加新键后顺序校验必须仍然生效');
  const safeExtended = (w as unknown as { safeExtend: (s: object) => typeof w })
    .safeExtend({ keyword: z.string().optional() });
  assert.equal(safeExtended.safeParse({ dateFrom: '2026-10-01', dateTo: '2026-01-01' }).success, false);
});

test('refine 之后：omit/pick/partial 与覆盖键的 extend 运行期抛错（坑 ⑧ 的真实边界）', () => {
  // 这五条都会被 zod 源码守卫拦住，消息里点名 safeExtend。类型层拦不住（refine 声明返回
  // `this`），所以只能靠运行时用例把边界钉死——将来 zod 若改了行为，这里会红。
  const w = makeWindow();
  const offending: Array<[string, () => unknown]> = [
    ['omit', () => (w as unknown as { omit: (m: object) => unknown }).omit({ dateFrom: true })],
    ['pick', () => (w as unknown as { pick: (m: object) => unknown }).pick({ dateFrom: true })],
    ['partial', () => (w as unknown as { partial: () => unknown }).partial()],
    ['merge', () => (w as unknown as { merge: (o: unknown) => unknown }).merge(z.object({ x: z.string() }))],
    ['extend 覆盖已有键', () => w.extend({ dateFrom: z.string().optional() })],
  ];
  for (const [label, fn] of offending) {
    assert.throws(fn, /refinements/, `${label} 应当抛 refinements 错误`);
  }
  // 加新键是安全的（与上面那条用例互为对照），避免把"禁 extend"当成一条铁律误传下去
  assert.doesNotThrow(() => w.extend({ extra: z.number().optional() }));
});

test('calendarDayIssue：真实日返回 null，虚假日返回「日期不存在」', () => {
  for (const s of ['2026-10-21', '2024-02-29', '2000-02-29']) {
    assert.equal(calendarDayIssue(s), null, `应放行 ${s}`);
  }
  for (const s of ['2026-02-31', '2025-02-29', '2026-13-01']) {
    assert.equal(calendarDayIssue(s), '日期不存在', `${s} 应报日历不存在`);
  }
});

test('calendarDayIssue：非严格字形一律报「格式」，loose input 无先形状门不可放行', () => {
  for (const s of ['2026-1-1', '2026-02-01-15', '2026/10/21', '2026-10-21 ', '2026-10-21T00:00:00Z', '', 'abc']) {
    assert.equal(calendarDayIssue(s), '日期格式须为 YYYY-MM-DD', `${JSON.stringify(s)} 应报格式错`);
    assert.notEqual(calendarDayIssue(s), null);
  }
});

test('optionalDateField：undefined 放行、合法日放行、非法日按门拒', () => {
  const opt = optionalDateField();
  assert.equal(opt.safeParse(undefined).success, true);
  assert.equal(opt.safeParse('2026-10-21').success, true);
  const shapeFail = opt.safeParse('2026-1-1');
  assert.equal(shapeFail.success, false);
  assert.equal(shapeFail.error!.issues[0]!.message, '日期格式须为 YYYY-MM-DD');
  const realFail = opt.safeParse('2026-02-31');
  assert.equal(realFail.success, false);
  assert.equal(realFail.error!.issues[0]!.message, '日期不存在');
});
