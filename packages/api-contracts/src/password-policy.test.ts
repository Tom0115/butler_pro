import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newPasswordSchema, PASSWORD_MIN_LENGTH, WEAK_PASSWORDS } from './password-policy.js';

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
});
