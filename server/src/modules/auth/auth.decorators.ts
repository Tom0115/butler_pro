import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { PermissionCode } from '@butler/api-contracts';

/** 豁免 JWT 校验的端点（登录、健康检查） */
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** 声明端点所需权限码（由 PermissionsGuard 全局消费）；权限码唯一来源 = 契约包，拼错编译期报错 */
export const PERMISSIONS_KEY = 'requiredPermissions';
export const RequirePermissions = (...codes: PermissionCode[]) =>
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

/** 运行时权限判断（服务层字段过滤/业务校验用）：permissions 已由 JwtAuthGuard 实时注入 */
export function hasPermission(operator: JwtUserPayload, code: PermissionCode): boolean {
  return (operator.permissions ?? []).includes(code);
}

/** 取当前请求用户（JwtAuthGuard 校验后注入） */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): JwtUserPayload =>
    ctx.switchToHttp().getRequest().user,
);
