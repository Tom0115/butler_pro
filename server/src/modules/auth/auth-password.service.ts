import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERR } from '@butler/api-contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../common/db/write-tx.js';
import { OperationLogService } from '../../common/logger/operation-log.service.js';
import { SESSION_EXPIRED_MESSAGE, signAccessToken } from '../../common/security/access-token.js';
import { passwordCrypto } from '../../common/security/password-crypto.js';
import { toWireId } from '../../common/utils/wire-id.js';
import { changePasswordLogEntry, toUserInfo } from './auth-plan.js';

@Injectable()
export class AuthPasswordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly opLog: OperationLogService,
  ) {}

  async changePassword(userId: bigint, oldPassword: string, newPassword: string) {
    const current = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!current) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, SESSION_EXPIRED_MESSAGE);
    }
    const oldOk = await passwordCrypto.compare(oldPassword, current.passwordHash);
    if (!oldOk) {
      throw new BizException(ERR.AUTH.OLD_PASSWORD_WRONG, '原密码不正确');
    }
    const passwordHash = await passwordCrypto.hash(newPassword);

    const updated = await withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.AUTH.UNAUTHORIZED, message: SESSION_EXPIRED_MESSAGE },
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
        await this.opLog.log(changePasswordLogEntry(row), { tx });
        return row;
      },
    );

    const token = await signAccessToken(this.config.getOrThrow<string>('jwtSecret'), {
      sub: toWireId(updated.id),
      username: updated.username,
      name: updated.name,
      tokenVersion: updated.tokenVersion,
    });
    return {
      success: true as const,
      token,
      user: toUserInfo(updated),
    };
  }
}
