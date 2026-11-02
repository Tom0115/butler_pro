import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY, type JwtUserPayload } from '../auth.decorators.js';

// 全局权限守卫：消费 @RequirePermissions() 元数据比对 token 内权限；未声明要求的端点直接放行
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[] | undefined>(
      PERMISSIONS_KEY,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (!required?.length) return true;

    // JwtAuthGuard 已注入 DB 实时权限（本 Guard 排在其后执行）
    const user = ctx.switchToHttp().getRequest().user as Required<JwtUserPayload>;
    const ok = required.every((code) => user.permissions.includes(code));
    if (!ok) throw new ForbiddenException();
    return true;
  }
}
