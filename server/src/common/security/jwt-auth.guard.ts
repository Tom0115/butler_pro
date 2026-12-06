import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { USER_STATUS } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { verifyAccessToken, type JwtClaims } from './access-token.js';
import { IS_PUBLIC_KEY } from './auth-context.js';
import { toDbId } from '../utils/wire-id.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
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
      payload = await verifyAccessToken(
        this.config.getOrThrow<string>('jwtSecret'),
        header.slice(7),
      );
    } catch {
      throw new UnauthorizedException();
    }

    const userId = toDbId(payload.sub);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        username: true,
        name: true,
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
      username: user.username,
      name: user.name,
      tokenVersion: user.tokenVersion,
    };
    return true;
  }
}
