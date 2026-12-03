import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { passwordCrypto } from './crypto.js';

describe('passwordCrypto.hash', () => {
  it('拒绝空密码与超过 72 UTF-8 字节的密码', () => {
    assert.throws(
      () => passwordCrypto.hash(''),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => passwordCrypto.hash('a'.repeat(73)),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => passwordCrypto.hash('密'.repeat(25)),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
  });

  it('72 字节边界内正常哈希且可验证通过', async () => {
    const ascii72 = 'a'.repeat(72);
    const han24 = '密'.repeat(24);
    const h1 = await passwordCrypto.hash(ascii72);
    const h2 = await passwordCrypto.hash(han24);
    assert.equal(await passwordCrypto.compare(ascii72, h1), true);
    assert.equal(await passwordCrypto.compare(han24, h2), true);
  });
});
