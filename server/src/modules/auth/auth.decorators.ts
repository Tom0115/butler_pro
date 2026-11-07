import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';


export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);



export interface JwtUserPayload {
  sub: string;
  username: string;
  name: string;
  tokenVersion: number;
}


export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): JwtUserPayload =>
    ctx.switchToHttp().getRequest().user,
);
