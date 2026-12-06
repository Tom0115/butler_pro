import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';

import 'reflect-metadata';
import { ERR, USER_STATUS } from '@butler/api-contracts';

type AppModuleCtor = new (...args: never[]) => unknown;

interface ProbeUserRow {
  id: bigint;
  username: string;
  status: string;
  lastLoginAt: Date | null;
  tokenVersion: number;
}

type PrismaServiceShape = {
  user: {
    findUnique(args: { where: { id: bigint } }): Promise<ProbeUserRow | null>;
    findFirst(args: { where: { username: string } }): Promise<ProbeUserRow | null>;
  };
  operationLog: {
    count(args: {
      where: { username: string; module: string; action?: string };
    }): Promise<number>;
  };
};

type PrismaServiceCtor = new (...args: never[]) => PrismaServiceShape;

const { AppModule } = require('../dist/app.module.js') as { AppModule: AppModuleCtor };
const { PrismaService } = require('../dist/common/prisma/prisma.service.js') as {
  PrismaService: PrismaServiceCtor;
};

const REQUEST_TIMEOUT_MS = 20_000;

interface PostResult {
  status: number;
  payload: Record<string, unknown>;
}

async function post(
  base: string,
  path: string,
  body: unknown,
  token?: string,
): Promise<PostResult> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: res.status, payload: (await res.json()) as Record<string, unknown> };
}

async function main() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error'],
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: '2mb' });
  app.setGlobalPrefix('api');
  await app.init();
  await app.listen(0);
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('监听随机端口失败');
  const base = `http://127.0.0.1:${address.port}/api`;

  const prisma = app.get(PrismaService);
  const { signAccessToken } = require('../dist/common/security/access-token.js') as {
    signAccessToken: (secret: string, claims: { sub: string; tokenVersion: number }) => Promise<string>;
  };
  const jwtSecret = app.get(ConfigService, { strict: false }).getOrThrow<string>('jwtSecret');

  const adminName = process.env.PROBE_USERNAME ?? 'admin';
  const admin = await prisma.user.findFirst({ where: { username: adminName } });
  if (!admin) throw new Error(`探针需要账号 ${adminName}（可用 PROBE_USERNAME 覆盖），库中不存在`);
  if (admin.status !== USER_STATUS.ENABLED) throw new Error(`账号 ${adminName} 状态不是启用`);
  const adminToken = await signAccessToken(jwtSecret, {
    sub: String(admin.id),
    tokenVersion: admin.tokenVersion,
  });

  const suffix = Date.now().toString(36);
  const username = `probe_auth_${suffix}`;
  const PASSWORD_1 = 'probe-pass-one-01';
  const PASSWORD_2 = 'probe-pass-two-02';
  const PASSWORD_3 = 'probe-pass-three-3';

  const failures: string[] = [];
  let assertions = 0;
  function expect(cond: boolean, label: string): void {
    assertions += 1;
    if (!cond) failures.push(label);
  }
  function bizCode(r: PostResult): string {
    return typeof r.payload.code === 'string' ? r.payload.code : '';
  }

  let created = false;
  try {
    const createRes = await post(
      base,
      '/system/user/create',
      { username, password: PASSWORD_1, name: '探针临时账号', remark: 'probe:auth 自造自清' },
      adminToken,
    );
    expect(createRes.status === 200 && bizCode(createRes) === ERR.OK, `建临时账号：${JSON.stringify(createRes.payload)}`);
    created = true;
    const createdUser = createRes.payload.data as { id: string; username: string } | null;
    if (!createdUser) throw new Error('临时账号创建失败，探针中止');

    const badLogin = await post(base, '/auth/login', { username, password: 'wrong-password' });
    expect(badLogin.status === 200 && bizCode(badLogin) === ERR.AUTH.BAD_CREDENTIALS, `错误密码登录应 AUTH_BAD_CREDENTIALS：${JSON.stringify(badLogin.payload)}`);
    const failedLogs = await prisma.operationLog.count({
      where: { username, module: 'auth', action: 'login_failed' },
    });
    expect(failedLogs >= 1, '登录失败必须留 LOGIN_FAILED 审计');

    const login1 = await post(base, '/auth/login', { username, password: PASSWORD_1 });
    expect(login1.status === 200 && bizCode(login1) === ERR.OK, `正确密码登录：${JSON.stringify(login1.payload)}`);
    const token1 = (login1.payload.data as { token?: string } | null)?.token;
    expect(typeof token1 === 'string' && token1.length > 0, '登录响应必须带 token');
    const loginLogs = await prisma.operationLog.count({
      where: { username, module: 'auth', action: 'login' },
    });
    expect(loginLogs >= 1, '成功登录必须留 LOGIN 审计');
    const rowAfterLogin = await prisma.user.findFirst({ where: { username } });
    expect(rowAfterLogin?.lastLoginAt != null, '成功登录必须回写 lastLoginAt');

    const me1 = await post(base, '/auth/me', {}, token1);
    expect(me1.status === 200 && bizCode(me1) === ERR.OK, `token1 访问 me：${JSON.stringify(me1.payload)}`);
    expect((me1.payload.data as { id?: string } | null)?.id === createdUser.id, 'me 返回的 wire id 必须与建档一致');

    const changeRes = await post(
      base,
      '/auth/change-password',
      { oldPassword: PASSWORD_1, newPassword: PASSWORD_2 },
      token1,
    );
    expect(changeRes.status === 200 && bizCode(changeRes) === ERR.OK, `改密：${JSON.stringify(changeRes.payload)}`);
    const token2 = (changeRes.payload.data as { token?: string } | null)?.token;
    expect(typeof token2 === 'string' && token2.length > 0, '改密响应必须换发新 token');
    const changeLogs = await prisma.operationLog.count({
      where: { username, module: 'auth', action: 'change_password' },
    });
    expect(changeLogs >= 1, '改密必须留 CHANGE_PASSWORD 审计');

    const meOld = await post(base, '/auth/me', {}, token1);
    expect(meOld.status === 401 && bizCode(meOld) === ERR.AUTH.UNAUTHORIZED, '改密后旧 token 必须 401 踢线');
    const meNew = await post(base, '/auth/me', {}, token2);
    expect(meNew.status === 200 && bizCode(meNew) === ERR.OK, '改密后新 token 必须可用');

    const toggleOff = await post(base, '/system/user/toggle-status', { id: createdUser.id }, adminToken);
    expect(toggleOff.status === 200 && bizCode(toggleOff) === ERR.OK, `停用临时账号：${JSON.stringify(toggleOff.payload)}`);
    const meDisabled = await post(base, '/auth/me', {}, token2);
    expect(meDisabled.status === 401 && bizCode(meDisabled) === ERR.AUTH.UNAUTHORIZED, '停用后旧 token 必须 401 踢线');

    const toggleOn = await post(base, '/system/user/toggle-status', { id: createdUser.id }, adminToken);
    expect(toggleOn.status === 200 && bizCode(toggleOn) === ERR.OK, `重新启用临时账号：${JSON.stringify(toggleOn.payload)}`);
    const meReenabled = await post(base, '/auth/me', {}, token2);
    expect(meReenabled.status === 401 && bizCode(meReenabled) === ERR.AUTH.UNAUTHORIZED, '重新启用后停用期递增的 tokenVersion 不回滚，旧 token 仍必须 401');

    const resetRes = await post(
      base,
      '/system/user/reset-password',
      { id: createdUser.id, newPassword: PASSWORD_3 },
      adminToken,
    );
    expect(resetRes.status === 200 && bizCode(resetRes) === ERR.OK, `管理员重置密码：${JSON.stringify(resetRes.payload)}`);
    const loginOldAfterReset = await post(base, '/auth/login', { username, password: PASSWORD_2 });
    expect(loginOldAfterReset.status === 200 && bizCode(loginOldAfterReset) === ERR.AUTH.BAD_CREDENTIALS, '重置后旧密码登录必须被拒');
    const login3 = await post(base, '/auth/login', { username, password: PASSWORD_3 });
    expect(login3.status === 200 && bizCode(login3) === ERR.OK, '重置后新密码登录必须成功');
    const token3 = (login3.payload.data as { token?: string } | null)?.token;
    const me3 = await post(base, '/auth/me', {}, token3);
    expect(me3.status === 200 && bizCode(me3) === ERR.OK, '重置后新登录 token 必须可用');

    const meAdmin = await post(base, '/auth/me', {}, adminToken);
    expect(meAdmin.status === 200 && bizCode(meAdmin) === ERR.OK, '操作者 token 访问 me 必须可用');
  } finally {
    if (created) {
      const row = await prisma.user.findFirst({ where: { username } });
      if (row && row.status === USER_STATUS.ENABLED) {
        await post(base, '/system/user/toggle-status', { id: String(row.id) }, adminToken);
      }
      const finalRow = await prisma.user.findFirst({ where: { username } });
      expect(finalRow?.status === USER_STATUS.DISABLED, '收尾必须停用临时账号（users 只能停用不能删除，留停用墓碑）');
    }
    await app.close();
  }

  if (failures.length > 0) {
    console.error(`[probe:auth] FAIL（${failures.length} 处）`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`[probe:auth] OK（${assertions} 断言：登录成败审计 / 改密踢线换发 / 停用踢线 / 重新启用不回滚版本 / 重置后旧密码失效新密码可用）`);
  console.log(`[probe:auth] 临时账号 ${username} 已停用留痕（users 无删除端点，墓碑属探针自造数据）`);
}

main().catch((e: unknown) => {
  console.error('[probe:auth] 启动失败:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
