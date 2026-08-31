import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  ChangePasswordSchema,
  LoginSchema,
} from '@butler/api-contracts';
import type {
  ChangePasswordDto,
  LoginDto,
  LoginResult,
  UserInfo,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AuthService } from './auth.service.js';
import { CurrentUser, Public } from './auth.decorators.js';
import type { JwtUserPayload } from './auth.decorators.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  login(
    @Body(new ZodValidationPipe(LoginSchema)) dto: LoginDto,
    @Req() req: Request,
  ): Promise<LoginResult> {
    const ip = req.ip ?? 'unknown';
    return this.auth.login(dto.username, dto.password, ip);
  }

  @Post('me')
  me(@CurrentUser() user: JwtUserPayload): Promise<UserInfo> {
    return this.auth.me(user.sub);
  }

  @Post('change-password')
  changePassword(
    @CurrentUser() user: JwtUserPayload,
    @Body(new ZodValidationPipe(ChangePasswordSchema)) dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.auth.changePassword(user.sub, dto.oldPassword, dto.newPassword, req.ip ?? '');
  }
}
