import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { USER_STATUS } from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { IS_PUBLIC_KEY, type JwtClaims } from '../auth.decorators.js';
import { toDbId } from '../../../common/utils/wire-id.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException();
    }
    let payload: JwtClaims;
    try {

      payload = await this.jwt.verifyAsync(header.slice(7), { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException();
    }

    const userId = toDbId(payload.sub);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        tokenVersion: true,
      },
    });
    if (!user || user.status !== USER_STATUS.ENABLED) {
      throw new UnauthorizedException();
    }
    if (user.tokenVersion !== payload.tokenVersion) {

      throw new UnauthorizedException();
    }

    req.user = {
      id: userId,
      username: payload.username,
      name: payload.name,
      tokenVersion: payload.tokenVersion,
    };
    return true;
  }
}
