import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERR, USER_STATUS } from '@butler/api-contracts';
import type { LoginResult } from '@butler/api-contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { logger } from '../../common/logger/logger.js';
import { OperationLogService } from '../../common/logger/operation-log.service.js';
import { signAccessToken } from '../../common/security/access-token.js';
import { passwordCrypto } from '../../common/security/password-crypto.js';
import { toWireId } from '../../common/utils/wire-id.js';
import { classifyLoginAttempt, loginFailedLogEntry, loginLogEntry, toUserInfo } from './auth-plan.js';

const DUMMY_PASSWORD_HASH = '$2b$10$kGoZAbHkRqgK9Ggr1sDWQeM1EqKmagrmyN6si1yN0NcypiHFWxA/C';

@Injectable()
export class AuthLoginService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly opLog: OperationLogService,
  ) {}

  async login(username: string, password: string): Promise<LoginResult> {
    const user = await this.prisma.user.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
    });
    const comparable = user !== null && user.status === USER_STATUS.ENABLED;
    const passwordValid = await passwordCrypto.compare(
      password,
      comparable ? user.passwordHash : DUMMY_PASSWORD_HASH,
    );
    const decision = classifyLoginAttempt({
      user,
      enabled: comparable,
      passwordValid,
    });
    if (decision.kind !== 'ok') {
      await this.opLog.log(
        loginFailedLogEntry(username, user?.id ?? null, decision.auditReason),
      );
      throw new BizException(ERR.AUTH.BAD_CREDENTIALS, '用户名或密码错误');
    }
    const loggedIn = decision.user;

    await this.prisma.user
      .update({ where: { id: loggedIn.id }, data: { lastLoginAt: new Date() } })
      .catch((e: unknown) => {
        logger.warn('登录后更新最近登录时间失败', {
          username: loggedIn.username,
          err: e,
        });
      });
    await this.opLog.log(loginLogEntry(loggedIn));

    const token = await signAccessToken(this.config.getOrThrow<string>('jwtSecret'), {
      sub: toWireId(loggedIn.id),
      username: loggedIn.username,
      name: loggedIn.name,
      tokenVersion: loggedIn.tokenVersion,
    });
    return {
      token,
      user: toUserInfo(loggedIn),
    };
  }
}
