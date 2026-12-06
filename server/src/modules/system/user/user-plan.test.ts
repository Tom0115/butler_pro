import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { USER_STATUS, type UserUpdateDto } from '@butler/api-contracts';
import {
  USER_ROW_SELECT,
  classifyUserToggle,
  classifyUserToggleMiss,
  planUserUpdate,
  toUserDto,
  userCreateLogEntry,
  userToggleStatusLogEntry,
  userToggleUpdateSql,
  userUpdateLogEntry,
  userResetPasswordLogEntry,
  type UserRow,
} from './user-plan.js';

const operator = { id: 1n, username: 'admin' } as never;

function makeRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: 5n,
    username: 'cashier',
    name: '收银员',
    status: 'enabled',
    version: 3,
    lastLoginAt: null,
    remark: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  } as UserRow;
}

describe('classifyUserToggle', () => {
  it('操作自己：恒拒绝（无论目标行是否存在、当前状态如何）', () => {
    assert.equal(classifyUserToggle(null, 7n, 7n).kind, 'self');
    assert.equal(classifyUserToggle({ status: 'disabled', version: 2 }, 7n, 7n).kind, 'self');
  });

  it('目标不存在：notFound', () => {
    assert.equal(classifyUserToggle(null, 1n, 7n).kind, 'notFound');
  });

  it('启用中 → 停用目标 + 原状态 + 期望版本', () => {
    const d = classifyUserToggle({ status: USER_STATUS.ENABLED, version: 4 }, 1n, 7n);
    assert.deepEqual(d, {
      kind: 'ok',
      currentStatus: 'enabled',
      targetStatus: 'disabled',
      expectedVersion: 4,
    });
  });

  it('已停用 → 启用目标（不递增 tokenVersion 由 SQL CASE 决定）', () => {
    const d = classifyUserToggle({ status: USER_STATUS.DISABLED, version: 9 }, 1n, 7n);
    assert.deepEqual(d, {
      kind: 'ok',
      currentStatus: 'disabled',
      targetStatus: 'enabled',
      expectedVersion: 9,
    });
  });
});

describe('classifyUserToggleMiss', () => {
  it('行没了 → notFound；版本不符 → conflict；版本相符 → lastUser', () => {
    assert.deepEqual(classifyUserToggleMiss(null, 4), { kind: 'notFound' });
    assert.deepEqual(classifyUserToggleMiss({ version: 5 }, 4), { kind: 'conflict' });
    assert.deepEqual(classifyUserToggleMiss({ version: 4 }, 4), { kind: 'lastUser' });
  });
});

describe('planUserUpdate', () => {
  it('只收变更键，未变字段不进 patch', () => {
    const dto = { id: '5', name: '新名', remark: '备注' } as UserUpdateDto;
    const plan = planUserUpdate(dto, { name: '旧名', remark: null });
    assert.deepEqual(plan.patch, { name: '新名', remark: '备注' });
    assert.deepEqual(plan.changedFields, ['name', 'remark']);
  });

  it('全部未变 → 空 patch 空 changedFields（写命令跳过写与审计）', () => {
    const dto = { id: '5', name: '同名', remark: null } as UserUpdateDto;
    const plan = planUserUpdate(dto, { name: '同名', remark: null });
    assert.deepEqual(plan.patch, {});
    assert.deepEqual(plan.changedFields, []);
  });

  it('remark 从有值改为 null 是变更', () => {
    const dto = { id: '5', name: '同名', remark: null } as UserUpdateDto;
    const plan = planUserUpdate(dto, { name: '同名', remark: '旧备注' });
    assert.deepEqual(plan.patch, { remark: null });
    assert.deepEqual(plan.changedFields, ['remark']);
  });
});

describe('userToggleUpdateSql', () => {
  it('CAS 谓词带 version，停用分支递增 token_version，最后启用账号守卫在 SQL 内', () => {
    const sql = userToggleUpdateSql({
      targetId: 7n,
      expectedVersion: 4,
      currentStatus: 'enabled',
      targetStatus: 'disabled',
    });
    assert.match(sql.text, /u\.version = /);
    assert.match(sql.text, /token_version = token_version \+ CASE/);
    assert.match(sql.text, /version = version \+ 1/);
    assert.match(sql.text, /SELECT count\(\*\) FROM users o WHERE o\.status = .* AND o\.id <> u\.id/);
    assert.match(sql.text, /RETURNING u\.id, u\.username/);
    assert.deepEqual(sql.values, ['disabled', 'disabled', 'disabled', 7n, 4, 'enabled', 'enabled', 'disabled', 'enabled']);
  });
});

describe('toUserDto', () => {
  it('wire id 字符串、时间格式化、lastLoginAt 可空', () => {
    const dto = toUserDto(makeRow({ lastLoginAt: new Date('2026-12-05T08:30:00Z') }));
    assert.equal(dto.id, '5');
    assert.equal(dto.status, 'enabled');
    assert.ok(dto.lastLoginAt && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(dto.lastLoginAt));
    assert.match(dto.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.equal(toUserDto(makeRow()).lastLoginAt, null);
  });
});

describe('审计 builder', () => {
  it('create detail 为账号档案快照，不含 passwordHash/version/tokenVersion', () => {
    const entry = userCreateLogEntry(operator, makeRow({ remark: '一号台' }));
    assert.equal(entry.module, 'system');
    assert.equal(entry.action, 'user_create');
    assert.equal(entry.targetId, 5n);
    assert.deepEqual(entry.detail, { username: 'cashier', name: '收银员', remark: '一号台' });
    const flat = JSON.stringify(entry, (_k, v: unknown) =>
      typeof v === 'bigint' ? Number(v) : v,
    );
    assert.ok(!flat.includes('passwordHash'));
    assert.ok(!flat.includes('tokenVersion'));
  });

  it('update detail 走 casAuditDetail 三形（changed + before + after 只含变更键）', () => {
    const before = { name: '旧名', remark: null };
    const row = makeRow({ name: '新名', remark: '新备注' });
    const entry = userUpdateLogEntry(operator, before, row, ['name', 'remark']);
    assert.equal(entry.action, 'user_update');
    assert.deepEqual(entry.detail, {
      changed: ['name', 'remark'],
      before: { name: '旧名', remark: null },
      after: { name: '新名', remark: '新备注' },
    });
  });

  it('resetPassword 审计只留 targetDesc，detail 为空', () => {
    const entry = userResetPasswordLogEntry(operator, makeRow());
    assert.equal(entry.action, 'user_reset_password');
    assert.equal(entry.targetDesc, '用户 cashier（收银员）');
    assert.equal(entry.detail, undefined);
  });

  it('toggleStatus 审计记录 before/after 状态', () => {
    const entry = userToggleStatusLogEntry(operator, 'enabled', makeRow({ status: 'disabled' }));
    assert.equal(entry.action, 'user_toggle_status');
    assert.deepEqual(entry.detail, { before: 'enabled', after: 'disabled' });
  });

  it('行形状断言：USER_ROW_SELECT 含 version 供 CAS 消费', () => {
    assert.ok('version' in USER_ROW_SELECT);
    assert.ok('tokenVersion' in USER_ROW_SELECT === false);
    assert.ok('passwordHash' in USER_ROW_SELECT === false);
  });
});
