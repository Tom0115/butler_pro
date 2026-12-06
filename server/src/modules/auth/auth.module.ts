import { Module } from '@nestjs/common';
import { AuthLoginService } from './auth-login.service.js';
import { AuthPasswordService } from './auth-password.service.js';
import { AuthQueryService } from './auth-query.service.js';
import { AuthController } from './auth.controller.js';

@Module({
  controllers: [AuthController],
  providers: [AuthLoginService, AuthQueryService, AuthPasswordService],
})
export class AuthModule {}
