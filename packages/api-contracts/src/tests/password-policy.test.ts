import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  newPasswordSchema,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  WEAK_PASSWORDS,
} from '../core/password-policy.js';

// 密码策略单测（2026-10-21 审计加固）：核心是「提长度但不锁死存量用户」——
// 策略只作用于新设密码，登录侧只校验非空。

const accepts = (v: string) => newPasswordSchema.safeParse(v).success;

describe('密码策略（新设密码）', () => {
  it('接受 8 位以上的混合密码', () => {
    for (const v of ['abcd1234', 'MyP@ssw0rd', '12345678a', 'a'.repeat(64) + '1']) {
      assert.equal(accepts(v), true, `应接受 ${v}`);
    }
  });

  it('拒绝短于 8 位', () => {
    for (const v of ['a1', 'abc123', 'abcdefg', '1234567']) {
      assert.equal(accepts(v), false, `应拒绝 ${v}`);
    }
  });

  it('拒绝纯数字（即便长度够）', () => {
    for (const v of ['12345678', '00000000', '123456789012']) {
      assert.equal(accepts(v), false, `应拒绝 ${v}`);
    }
  });

  it('长度边界：恰好 8 位且含字母即通过', () => {
    assert.equal(PASSWORD_MIN_LENGTH, 8);
    assert.equal(accepts('1234567a'), true);
    assert.equal(accepts('12345678'), false, '8 位纯数字仍拒绝');
  });

  it('弱密码名单含 seed 初始密码与常见占位', () => {
    assert.ok(WEAK_PASSWORDS.includes('admin123456'));
    assert.ok(WEAK_PASSWORDS.includes('123456'));
    // 名单是"登录后强制改密"的判定依据，不是新密码校验的一部分
    assert.equal(accepts('admin123456'), true, 'admin123456 长度达标，允许作为新密码由用户自行选择');
  });

  // bcrypt 只取前 72 字节：超出的部分静默丢弃，密码后半段形同虚设（2026-10-26 加固）。
  // 上限按字节算，故纯 ASCII 恰好 72 通过、73 拒绝；汉字一字 3 字节，24 字即满。
  it('长度上限：按 UTF-8 字节卡 72', () => {
    assert.equal(PASSWORD_MAX_BYTES, 72);
    assert.equal(accepts('a'.repeat(71) + '1'), true, '恰好 72 字节（含字母）应通过');
    assert.equal(accepts('a'.repeat(72) + '1'), false, '73 字节应拒绝');
    assert.equal(accepts('a'.repeat(100)), false, '100 字节应拒绝');
  });

  it('长度上限：汉字按 3 字节折算，24 字满额', () => {
    // '密' × 23 + 'a' = 70 字节，通过；再加一个字 → 73 字节，拒绝
    assert.equal(accepts('密'.repeat(23) + 'a'), true, '70 字节应通过');
    assert.equal(accepts('密'.repeat(24) + 'a'), false, '73 字节应拒绝');
  });

  it('超长密码给出可读中文提示（非英文兜底）', () => {
    const r = newPasswordSchema.safeParse('a'.repeat(100));
    assert.equal(r.success, false);
    if (r.success) return;
    const msg = r.error.issues[0]?.message ?? '';
    assert.match(msg, /密码最长 72 字节/);
    assert.doesNotMatch(msg, /Too big|characters|expected/i, '不得漏出 zod 英文原文');
  });
});
