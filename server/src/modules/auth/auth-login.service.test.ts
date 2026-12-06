import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { verifyAccessToken } from '../../common/security/access-token.js';
import { passwordCrypto } from '../../common/security/password-crypto.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { OperationLogService } from '../../common/logger/operation-log.service.js';
import { AuthLoginService } from './auth-login.service.js';

const SECRET = 'unit-test-secret-0123456789';

type LogEntry = Record<string, unknown>;

type UpdateArgs = { where?: { id?: bigint }; data?: Record<string, unknown> };

function makeService(
  user: Record<string, unknown> | null,
  updateImpl?: (args: UpdateArgs) => Promise<unknown>,
) {
  const logs: LogEntry[] = [];
  const prisma = {
    user: {
      findFirst: async () => user,
      update: updateImpl ?? (async () => user),
    },
  };
  const opLog = {
    log: async (entry: LogEntry) => {
      logs.push(entry);
    },
  };
  const config = { getOrThrow: () => SECRET };
  const service = new AuthLoginService(
    prisma as unknown as PrismaService,
    config as never,
    opLog as unknown as OperationLogService,
  );
  return { service, logs, opLog };
}

describe('AuthLoginService.login', () => {
  it('未知用户：BAD_CREDENTIALS + 审计 userId=null 且 reason=用户不存在', async () => {
    const { service, logs } = makeService(null);
    const err = await service.login('ghost', 'pw123456').catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.AUTH.BAD_CREDENTIALS);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.userId, null);
    assert.deepEqual(logs[0]!.detail, { reason: '用户不存在' });
  });

  it('停用用户：BAD_CREDENTIALS + 审计带 userId 与停用档原因', async () => {
    const hash = await passwordCrypto.hash('right-pass');
    const { service, logs } = makeService({
      id: 7n,
      username: 'cashier',
      name: '收银员',
      status: 'disabled',
      tokenVersion: 2,
      passwordHash: hash,
    });
    const err = await service.login('cashier', 'right-pass').catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.AUTH.BAD_CREDENTIALS);
    assert.equal(logs[0]!.userId, 7n);
    assert.deepEqual(logs[0]!.detail, { reason: '密码错误或账号停用' });
  });

  it('密码错误：BAD_CREDENTIALS 且不发 login 成功审计', async () => {
    const hash = await passwordCrypto.hash('right-pass');
    const { service, logs } = makeService({
      id: 7n,
      username: 'cashier',
      name: '收银员',
      status: 'enabled',
      tokenVersion: 0,
      passwordHash: hash,
    });
    const err = await service.login('cashier', 'wrong-pass').catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.AUTH.BAD_CREDENTIALS);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.userId, 7n);
  });

  it('成功登录：lastLoginAt 更新 + login 审计 + token claims 可验', async () => {
    const hash = await passwordCrypto.hash('right-pass');
    let updateArgs: { where?: { id?: bigint }; data?: Record<string, unknown> } = {};
    const { service, logs } = makeService(
      {
        id: 7n,
        username: 'cashier',
        name: '收银员',
        status: 'enabled',
        tokenVersion: 4,
        passwordHash: hash,
      },
      async (args?: UpdateArgs) => {
        updateArgs = args ?? {};
        return true;
      },
    );
    const r = await service.login('cashier', 'right-pass');
    assert.equal(updateArgs.where?.id, 7n);
    assert.ok(updateArgs.data?.lastLoginAt instanceof Date);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.userId, 7n);
    const claims = await verifyAccessToken(SECRET, r.token);
    assert.equal(claims.sub, '7');
    assert.equal(claims.tokenVersion, 4);
    assert.equal('username' in claims, false);
    assert.equal('name' in claims, false);
    assert.deepEqual(r.user, { id: '7', username: 'cashier', name: '收银员' });
  });

  it('lastLoginAt 更新失败不阻断登录：仅告警仍发 token', async () => {
    const hash = await passwordCrypto.hash('right-pass');
    const { service } = makeService(
      {
        id: 7n,
        username: 'cashier',
        name: '收银员',
        status: 'enabled',
        tokenVersion: 0,
        passwordHash: hash,
      },
      async () => {
        throw new Error('db busy');
      },
    );
    const r = await service.login('cashier', 'right-pass');
    const claims = await verifyAccessToken(SECRET, r.token);
    assert.equal(claims.sub, '7');
  });
});
