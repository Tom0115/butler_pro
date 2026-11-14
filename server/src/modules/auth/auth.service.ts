import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ERR, LOG_ACTIONS, LOG_MODULES, USER_STATUS, WEAK_PASSWORDS } from '@butler/api-contracts';
import type { UserInfo } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { toWireId } from '../../common/utils/wire-id.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { passwordCrypto } from '../../common/utils/crypto.js';
import { logger } from '../../common/logger/index.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from './auth.decorators.js';

const JWT_EXPIRES = '7d';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly opLog: OperationLogService,
  ) {}

  async login(username: string, password: string) {
    const user = await this.prisma.user.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
      include: { role: true },
    });
    const valid =
      user && user.status === USER_STATUS.ENABLED
        ? await passwordCrypto.compare(password, user.passwordHash)
        : false;
    if (!user || !valid) {
      await this.opLog.log({
        userId: user?.id ?? null,
        username,
        module: LOG_MODULES.AUTH,
        action: LOG_ACTIONS.LOGIN_FAILED,
        detail: { reason: !user ? '用户不存在' : '密码错误或账号停用' },
      });
      throw new BizException(ERR.AUTH.BAD_CREDENTIALS, '用户名或密码错误');
    }

    await this.prisma.user
      .update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      .catch(() => undefined);

    const weak = WEAK_PASSWORDS.includes(password);
    if (weak && !user.mustChangePassword) {
      await this.prisma.user
        .update({ where: { id: user.id }, data: { mustChangePassword: true } })
        .catch(() => undefined);
      logger.warn(`用户 ${user.username} 使用已知弱密码，已标记强制改密`);
    }

    await this.opLog.log({
      userId: user.id,
      username: user.username,
      module: LOG_MODULES.AUTH,
      action: LOG_ACTIONS.LOGIN,
    });

    const payload: JwtUserPayload = {
      sub: user.id.toString(),
      username: user.username,
      name: user.name,
      tokenVersion: user.tokenVersion,
    };
    const token = await this.jwt.signAsync(payload, { expiresIn: JWT_EXPIRES });
    return {
      token,
      user: this.toUserInfo(user, weak || user.mustChangePassword),
    };
  }

  async me(userId: string): Promise<UserInfo> {
    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(userId) },
      include: { role: true },
    });

    if (!user) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
    }
    return this.toUserInfo(user);
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
  ) {
    const current = await this.prisma.user.findUnique({
      where: { id: BigInt(userId) },
    });
    if (!current) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
    }
    const oldOk = await passwordCrypto.compare(oldPassword, current.passwordHash);
    if (!oldOk) {
      throw new BizException(ERR.AUTH.OLD_PASSWORD_WRONG, '原密码不正确');
    }

    const updated = await guardDb(
      async () =>
        this.prisma.user.update({
          where: { id: current.id },
          data: {
            passwordHash: await passwordCrypto.hash(newPassword),
            mustChangePassword: false,
            tokenVersion: { increment: 1 },
          },
          include: { role: true },
        }),
      { notFound: { code: ERR.AUTH.UNAUTHORIZED, message: '登录已过期，请重新登录' } },
    );
    const payload: JwtUserPayload = {
      sub: updated.id.toString(),
      username: updated.username,
      name: updated.name,
      tokenVersion: updated.tokenVersion,
    };
    const token = await this.jwt.signAsync(payload, { expiresIn: JWT_EXPIRES });
    await this.opLog.log({
      userId: updated.id,
      username: updated.username,
      module: LOG_MODULES.AUTH,
      action: LOG_ACTIONS.CHANGE_PASSWORD,
      targetId: updated.id,
      targetDesc: `用户 ${updated.username}`,
    });
    return {
      success: true as const,
      token,
      user: this.toUserInfo(updated),
    };
  }

  private toUserInfo(
    user: { id: bigint; username: string; name: string; mustChangePassword: boolean; role: { name: string } },

    forceChangePassword = false,
  ): UserInfo {
    return {
      id: toWireId(user.id),
      username: user.username,
      name: user.name,
      role: user.role.name,
      mustChangePassword: forceChangePassword || user.mustChangePassword,
    };
  }

}
