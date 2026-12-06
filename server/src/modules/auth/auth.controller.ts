import { Body, Controller, Post } from '@nestjs/common';
import {
  ChangePasswordSchema,
  LoginRequestSchema,
} from '@butler/api-contracts';
import type {
  ChangePasswordDto,
  LoginRequest,
  LoginResult,
  UserInfoDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AuthService } from './auth.service.js';
import { CurrentUser, Public } from '../../common/security/auth-context.js';
import type { AuthUser } from '../../common/security/auth-context.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  login(@Body(new ZodValidationPipe(LoginRequestSchema)) dto: LoginRequest): Promise<LoginResult> {
    return this.auth.login(dto.username, dto.password);
  }

  @Post('me')
  me(@CurrentUser() user: AuthUser): Promise<UserInfoDto> {
    return this.auth.me(user.id);
  }

  @Post('change-password')
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ChangePasswordSchema)) dto: ChangePasswordDto,
  ) {
    return this.auth.changePassword(user.id, dto.oldPassword, dto.newPassword);
  }
}
