import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JWT_EXPIRES, signAccessToken, verifyAccessToken } from './access-token.js';

const SECRET_A = 'unit-secret-a-0123456789abcdef';
const SECRET_B = 'unit-secret-b-0123456789abcdef';

const claims = {
  sub: '42',
  username: 'cashier',
  name: '收银员',
  tokenVersion: 7,
};

describe('access-token', () => {
  it('签验往返：claims 无损（iat/exp 由签发侧附加）', async () => {
    const token = await signAccessToken(SECRET_A, claims);
    const decoded = await verifyAccessToken(SECRET_A, token);
    assert.equal(decoded.sub, claims.sub);
    assert.equal(decoded.username, claims.username);
    assert.equal(decoded.name, claims.name);
    assert.equal(decoded.tokenVersion, claims.tokenVersion);
    assert.equal(typeof decoded.exp, 'number');
  });

  it('秘钥不匹配：验签拒绝', async () => {
    const token = await signAccessToken(SECRET_A, claims);
    await assert.rejects(() => verifyAccessToken(SECRET_B, token));
  });

  it('篡改 token：验签拒绝', async () => {
    const token = await signAccessToken(SECRET_A, claims);
    const tampered = token.slice(0, -3) + (token.endsWith('aaa') ? 'bbb' : 'aaa');
    await assert.rejects(() => verifyAccessToken(SECRET_A, tampered));
  });

  it('HS256 钉死：token 头部算法恒 HS256', async () => {
    const token = await signAccessToken(SECRET_A, claims);
    const header = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString('utf8')) as {
      alg: string;
    };
    assert.equal(header.alg, 'HS256');
    assert.notEqual(JWT_EXPIRES, '');
  });
});
