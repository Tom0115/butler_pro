import { Body, Controller, Post } from '@nestjs/common';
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
  login(@Body(new ZodValidationPipe(LoginSchema)) dto: LoginDto): Promise<LoginResult> {
    return this.auth.login(dto.username, dto.password);
  }

  @Post('me')
  me(@CurrentUser() user: JwtUserPayload): Promise<UserInfo> {
    return this.auth.me(user.sub);
  }

  @Post('change-password')
  changePassword(
    @CurrentUser() user: JwtUserPayload,
    @Body(new ZodValidationPipe(ChangePasswordSchema)) dto: ChangePasswordDto,
  ) {
    return this.auth.changePassword(user.sub, dto.oldPassword, dto.newPassword);
  }
}
