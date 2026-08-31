import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';

/** 豁免 JWT 校验的端点（登录、健康检查） */
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** 声明端点所需权限码（由 PermissionsGuard 全局消费） */
export const PERMISSIONS_KEY = 'requiredPermissions';
export const RequirePermissions = (...codes: string[]) =>
  SetMetadata(PERMISSIONS_KEY, codes);

/** JWT payload 结构 */
export interface JwtUserPayload {
  sub: string; // userId
  username: string;
  name: string;
  permissions: string[];
}

/** 取当前请求用户（JwtAuthGuard 校验后注入） */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): JwtUserPayload =>
    ctx.switchToHttp().getRequest().user,
);
