import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ERR, LOG_ACTIONS, LOG_MODULES, USER_STATUS } from '@butler/api-contracts';
import type { UserInfo } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { passwordCrypto } from '../../common/utils/crypto.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from './auth.decorators.js';

const JWT_EXPIRES = '7d';

/** 登录限流（C3，单实例内存版）：同 IP 15 分钟内最多 10 次失败 */
const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly failCounts = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly opLog: OperationLogService,
  ) {}

  async login(username: string, password: string, ip: string) {
    this.assertNotRateLimited(ip);

    const user = await this.prisma.user.findUnique({
      where: { username },
      include: { role: true },
    });
    const valid =
      user && user.status === USER_STATUS.ENABLED
        ? await passwordCrypto.compare(password, user.passwordHash)
        : false;
    if (!user || !valid) {
      this.recordFail(ip);
      await this.opLog.log({
        userId: user?.id ?? null,
        username,
        module: LOG_MODULES.AUTH,
        action: LOG_ACTIONS.LOGIN_FAILED,
        detail: { reason: !user ? '用户不存在' : '密码错误或账号停用' },
        ip,
      });
      throw new BizException(ERR.AUTH.BAD_CREDENTIALS, '用户名或密码错误');
    }

    this.failCounts.delete(ip);
    // 收尾记账容忍竞态：用户恰好此刻被停用/删除时跳过记账（不抛错影响登录结果）
    await this.prisma.user
      .update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      .catch(() => undefined);
    await this.opLog.log({
      userId: user.id,
      username: user.username,
      module: LOG_MODULES.AUTH,
      action: LOG_ACTIONS.LOGIN,
      ip,
    });

    const payload: JwtUserPayload = {
      sub: user.id.toString(),
      username: user.username,
      name: user.name,
      permissions: user.role.permissions as string[],
    };
    const token = await this.jwt.signAsync(payload, { expiresIn: JWT_EXPIRES });
    return { token, user: this.toUserInfo(user, payload.permissions) };
  }

  async me(userId: string): Promise<UserInfo> {
    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(userId) },
      include: { role: true },
    });
    // token 有效但用户已被并发删除/停用 → 统一按未登录处理（401 由过滤器映射）
    if (!user) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
    }
    return this.toUserInfo(user, user.role.permissions as string[]);
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
    ip: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(userId) },
    });
    if (!user) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
    }
    const oldOk = await passwordCrypto.compare(oldPassword, user.passwordHash);
    if (!oldOk) {
      throw new BizException(ERR.AUTH.OLD_PASSWORD_WRONG, '原密码不正确');
    }
    await guardDb(
      async () =>
        this.prisma.user.update({
          where: { id: user.id },
          data: {
            passwordHash: await passwordCrypto.hash(newPassword),
            mustChangePassword: false,
          },
        }),
      { notFound: { code: ERR.AUTH.UNAUTHORIZED, message: '登录已过期，请重新登录' } },
    );
    await this.opLog.log({
      userId: user.id,
      username: user.username,
      module: LOG_MODULES.AUTH,
      action: LOG_ACTIONS.CHANGE_PASSWORD,
      targetId: user.id,
      targetDesc: `用户 ${user.username}`,
      ip,
    });
    return { success: true as const };
  }

  private toUserInfo(
    user: { id: bigint; username: string; name: string; mustChangePassword: boolean; role: { name: string } },
    permissions: string[],
  ): UserInfo {
    return {
      id: Number(user.id),
      username: user.username,
      name: user.name,
      role: user.role.name,
      permissions,
      mustChangePassword: user.mustChangePassword,
    };
  }

  private assertNotRateLimited(ip: string) {
    const rec = this.failCounts.get(ip);
    if (!rec) return;
    if (Date.now() - rec.windowStart > WINDOW_MS) {
      this.failCounts.delete(ip);
      return;
    }
    if (rec.count >= MAX_FAILS) {
      throw new BizException(
        ERR.AUTH.TOO_MANY_ATTEMPTS,
        '尝试次数过多，请 15 分钟后再试',
      );
    }
  }

  private recordFail(ip: string) {
    const now = Date.now();
    const rec = this.failCounts.get(ip);
    if (!rec || now - rec.windowStart > WINDOW_MS) {
      this.failCounts.set(ip, { count: 1, windowStart: now });
    } else {
      rec.count += 1;
    }
  }
}
