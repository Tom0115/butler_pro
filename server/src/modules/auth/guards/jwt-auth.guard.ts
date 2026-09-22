import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { USER_STATUS } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { IS_PUBLIC_KEY, type JwtUserPayload } from '../auth.decorators.js';

/**
 * 全局 JWT 守卫：校验 Bearer token + DB 实时状态（backend.md 认证体系）。
 * - 用户停用/删除即时生效
 * - tokenVersion 比对：改密/重置密码后旧 token 立即失效（B3）
 * - 权限从 DB 实时读取注入 req.user（角色调整即时生效，B4；DB 是权限唯一真相源）
 */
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
      payload = await this.jwt.verifyAsync(header.slice(7));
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
