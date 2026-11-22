import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newPasswordSchema, PASSWORD_MAX_BYTES } from '../core/password-policy.js';

const accepts = (v: string) => newPasswordSchema.safeParse(v).success;

describe('密码策略（新设密码）', () => {
  it('拒绝空串', () => {
    assert.equal(accepts(''), false);
  });

  it('接受短密码与短混合密码（不再设最小长度）', () => {
    for (const v of ['123456', '12345678', 'abc']) {
      assert.equal(accepts(v), true, `应接受 ${v}`);
    }
  });

  it('长度上限：按 UTF-8 字节卡 72', () => {
    assert.equal(PASSWORD_MAX_BYTES, 72);
    assert.equal(accepts('a'.repeat(72)), true, '恰好 72 字节应通过');
    assert.equal(accepts('a'.repeat(73)), false, '73 字节应拒绝');
    assert.equal(accepts('a'.repeat(100)), false, '100 字节应拒绝');
  });

  it('长度上限：汉字按 3 字节折算，24 字满额', () => {
    assert.equal(accepts('密'.repeat(24)), true, '72 字节应通过');
    assert.equal(accepts('密'.repeat(25)), false, '75 字节应拒绝');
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
