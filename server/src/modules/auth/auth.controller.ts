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
import { CurrentUser, Public } from '../../common/security/auth-context.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import { AuthLoginService } from './auth-login.service.js';
import { AuthPasswordService } from './auth-password.service.js';
import { AuthQueryService } from './auth-query.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly loginService: AuthLoginService,
    private readonly queryService: AuthQueryService,
    private readonly passwordService: AuthPasswordService,
  ) {}

  @Public()
  @Post('login')
  login(@Body(new ZodValidationPipe(LoginRequestSchema)) dto: LoginRequest): Promise<LoginResult> {
    return this.loginService.login(dto.username, dto.password);
  }

  @Post('me')
  me(@CurrentUser() user: AuthUser): Promise<UserInfoDto> {
    return this.queryService.me(user.id);
  }

  @Post('change-password')
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ChangePasswordSchema)) dto: ChangePasswordDto,
  ) {
    return this.passwordService.changePassword(user.id, dto.oldPassword, dto.newPassword);
  }
}
