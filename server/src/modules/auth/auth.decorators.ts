import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';

// 豁免 JWT 校验的端点（登录、健康检查）
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

// JWT payload 只放身份标识 + tokenVersion。2026-11-02 起系统不再有权限码：登录后即可用全部功能，
// 敏感操作靠 operation_logs 留痕（谁、何时、before/after）而不是"事前门"。
export interface JwtUserPayload {
  sub: string; // userId
  username: string;
  name: string;
  tokenVersion: number;
}

// 取当前请求用户（JwtAuthGuard 校验后注入）
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): JwtUserPayload =>
    ctx.switchToHttp().getRequest().user,
);
