import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERR, LOG_ACTIONS, LOG_MODULES, USER_STATUS } from '@butler/api-contracts';
import type { UserInfoDto } from '@butler/api-contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { toWireId } from '../../common/utils/wire-id.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../common/db/write-tx.js';
import { passwordCrypto } from '../../common/security/password-crypto.js';
import { OperationLogService } from '../../common/logger/operation-log.service.js';
import { signAccessToken, type JwtClaims } from '../../common/security/access-token.js';


@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly opLog: OperationLogService,
  ) {}

  async login(username: string, password: string) {
    const user = await this.prisma.user.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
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

    await this.opLog.log({
      userId: user.id,
      username: user.username,
      module: LOG_MODULES.AUTH,
      action: LOG_ACTIONS.LOGIN,
    });

    const payload: JwtClaims = {
      sub: user.id.toString(),
      username: user.username,
      name: user.name,
      tokenVersion: user.tokenVersion,
    };
    const token = await signAccessToken(this.config.getOrThrow<string>('jwtSecret'), payload);
    return {
      token,
      user: this.toUserInfo(user),
    };
  }

  async me(userId: bigint): Promise<UserInfoDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
    }
    return this.toUserInfo(user);
  }

  async changePassword(
    userId: bigint,
    oldPassword: string,
    newPassword: string,
  ) {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!current) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, '登录已过期，请重新登录');
    }
    const oldOk = await passwordCrypto.compare(oldPassword, current.passwordHash);
    if (!oldOk) {
      throw new BizException(ERR.AUTH.OLD_PASSWORD_WRONG, '原密码不正确');
    }

    const passwordHash = await passwordCrypto.hash(newPassword);
    const updated = await withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.AUTH.UNAUTHORIZED, message: '登录已过期，请重新登录' },
        context: 'changePassword',
      },
      async (tx) => {
        const row = await tx.user.update({
          where: { id: current.id },
          data: {
            passwordHash,
            tokenVersion: { increment: 1 },
          },
        });
        await this.opLog.log(
          {
            userId: row.id,
            username: row.username,
            module: LOG_MODULES.AUTH,
            action: LOG_ACTIONS.CHANGE_PASSWORD,
            targetId: row.id,
            targetDesc: `用户 ${row.username}`,
          },
          { tx },
        );
        return row;
      },
    );
    const payload: JwtClaims = {
      sub: updated.id.toString(),
      username: updated.username,
      name: updated.name,
      tokenVersion: updated.tokenVersion,
    };
    const token = await signAccessToken(this.config.getOrThrow<string>('jwtSecret'), payload);
    return {
      success: true as const,
      token,
      user: this.toUserInfo(updated),
    };
  }

  private toUserInfo(user: { id: bigint; username: string; name: string }): UserInfoDto {
    return {
      id: toWireId(user.id),
      username: user.username,
      name: user.name,
    };
  }

}
