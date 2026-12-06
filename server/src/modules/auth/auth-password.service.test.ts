import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { verifyAccessToken } from '../../common/security/access-token.js';
import { passwordCrypto } from '../../common/security/password-crypto.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { OperationLogService } from '../../common/logger/operation-log.service.js';
import { AuthPasswordService } from './auth-password.service.js';

const SECRET = 'unit-test-secret-0123456789';

type LogEntry = Record<string, unknown>;

async function makeService(row: Record<string, unknown> | null) {
  const logs: LogEntry[] = [];
  const optsSeen: Array<{ tx?: unknown } | undefined> = [];
  const updateDatas: Array<Record<string, unknown>> = [];
  let txOpened = 0;
  const updatedRow = row
    ? { ...row, tokenVersion: (row.tokenVersion as number) + 1 }
    : null;
  const tx = {
    user: {
      update: async (args: { data: Record<string, unknown> }) => {
        updateDatas.push(args.data);
        return updatedRow;
      },
    },
  };
  const prisma = {
    user: {
      findUnique: async () => row,
    },
    $transaction: async (fn: (t: unknown) => Promise<unknown>) => {
      txOpened += 1;
      return fn(tx);
    },
  };
  const opLog = {
    log: async (entry: LogEntry, opts?: { tx?: unknown }) => {
      logs.push(entry);
      optsSeen.push(opts);
    },
  };
  const config = { getOrThrow: () => SECRET };
  const service = new AuthPasswordService(
    prisma as unknown as PrismaService,
    config as never,
    opLog as unknown as OperationLogService,
  );
  return { service, logs, optsSeen, updateDatas, txOpened, updatedRow };
}

describe('AuthPasswordService.changePassword', () => {
  it('用户不存在：会话过期错误且不开事务', async () => {
    const { service, txOpened } = await makeService(null);
    const err = await service.changePassword(7n, 'old', 'NewPass1').catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.AUTH.UNAUTHORIZED);
    assert.equal(txOpened, 0);
  });

  it('原密码错误：OLD_PASSWORD_WRONG 且不开事务、无审计', async () => {
    const hash = await passwordCrypto.hash('real-old');
    const { service, logs, txOpened } = await makeService({
      id: 7n,
      username: 'cashier',
      name: '收银员',
      status: 'enabled',
      tokenVersion: 2,
      passwordHash: hash,
    });
    const err = await service.changePassword(7n, 'wrong-old', 'NewPass1').catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.AUTH.OLD_PASSWORD_WRONG);
    assert.equal(txOpened, 0);
    assert.equal(logs.length, 0);
  });

  it('成功：tokenVersion 递增写库 + 审计与写同事务 + 新 token 可验且 claims 是新版本', async () => {
    const hash = await passwordCrypto.hash('real-old');
    const { service, logs, optsSeen, updateDatas, updatedRow } = await makeService({
      id: 7n,
      username: 'cashier',
      name: '收银员',
      status: 'enabled',
      tokenVersion: 2,
      passwordHash: hash,
    });
    const r = await service.changePassword(7n, 'real-old', 'NewPass1');
    assert.deepEqual(updateDatas[0]!.tokenVersion, { increment: 1 });
    assert.ok(updateDatas[0]!.passwordHash !== hash, '必须写入新哈希');
    assert.equal(logs.length, 1);
    assert.ok(optsSeen[0]?.tx, '审计必须带 { tx }');
    assert.equal(updatedRow!.tokenVersion, 3);
    const claims = await verifyAccessToken(SECRET, r.token);
    assert.equal(claims.sub, '7');
    assert.equal(claims.tokenVersion, 3);
    assert.equal('username' in claims, false);
    assert.equal('name' in claims, false);
    assert.equal(r.success, true);
    assert.deepEqual(r.user, { id: '7', username: 'cashier', name: '收银员' });
  });
});
