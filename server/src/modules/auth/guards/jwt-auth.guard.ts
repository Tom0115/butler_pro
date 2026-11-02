import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { USER_STATUS } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { IS_PUBLIC_KEY, type JwtUserPayload } from '../auth.decorators.js';

// 全局 JWT 守卫：校验 token + DB 实时状态（停用即失效）；tokenVersion 让改密后旧 token 作废；权限每请求从 DB 读（B3/B4）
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
    let payload: JwtUserPayload;
    try {
      // 显式限定 HS256：不依赖库的默认拒绝行为——升级/换库时默认值会变，写死后非对称/空算法在这里直接拒
      payload = await this.jwt.verifyAsync(header.slice(7), { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(payload.sub) },
      select: {
        status: true,
        tokenVersion: true,
        role: { select: { permissions: true } },
      },
    });
    if (!user || user.status !== USER_STATUS.ENABLED) {
      throw new UnauthorizedException();
    }
    if (user.tokenVersion !== payload.tokenVersion) {
      // 密码已改/被重置：旧 token 一律拒绝
      throw new UnauthorizedException();
    }

    req.user = { ...payload, permissions: user.role.permissions as string[] };
    return true;
  }
}
