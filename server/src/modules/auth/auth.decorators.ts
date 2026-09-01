import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';

/** 豁免 JWT 校验的端点（登录、健康检查） */
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** 声明端点所需权限码（由 PermissionsGuard 全局消费） */
export const PERMISSIONS_KEY = 'requiredPermissions';
export const RequirePermissions = (...codes: string[]) =>
  SetMetadata(PERMISSIONS_KEY, codes);

/**
 * JWT payload：仅身份标识 + tokenVersion。
 * permissions 不入 payload——由 JwtAuthGuard 每请求从 DB 读取注入（角色实时生效）。
 */
export interface JwtUserPayload {
  sub: string; // userId
  username: string;
  name: string;
  tokenVersion: number;
  /** Guard 从 DB 实时读取后注入；签发 token 时不包含 */
  permissions?: string[];
}

/** 取当前请求用户（JwtAuthGuard 校验后注入） */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): JwtUserPayload =>
    ctx.switchToHttp().getRequest().user,
);
