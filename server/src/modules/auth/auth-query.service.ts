import { Injectable } from '@nestjs/common';
import { ERR } from '@butler/api-contracts';
import type { UserInfoDto } from '@butler/api-contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { SESSION_EXPIRED_MESSAGE } from '../../common/security/access-token.js';
import { toUserInfo } from './auth-plan.js';

@Injectable()
export class AuthQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async me(userId: bigint): Promise<UserInfoDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new BizException(ERR.AUTH.UNAUTHORIZED, SESSION_EXPIRED_MESSAGE);
    }
    return toUserInfo(user);
  }
}
