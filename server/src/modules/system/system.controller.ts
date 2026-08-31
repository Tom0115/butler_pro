import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  UserIdSchema,
  UserCreateSchema,
  UserListQuerySchema,
  UserResetPasswordSchema,
  UserUpdateSchema,
  LogListQuerySchema,
  type LogListQuery,
  type UserIdDto,
  type UserCreateDto,
  type UserDto,
  type UserListQuery,
  type UserResetPasswordDto,
  type UserUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { UserService } from './user.service.js';
import { LogService } from './log.service.js';

@Controller('system')
@RequirePermissions('system.user')
export class SystemController {
  constructor(
    private readonly userService: UserService,
    private readonly logService: LogService,
  ) {}

  @Post('user/list')
  userList(
    @Body(new ZodValidationPipe(UserListQuerySchema)) query: UserListQuery,
  ) {
    return this.userService.list(query);
  }

  @Post('user/role-options')
  roleOptions() {
    return this.userService.roleOptions();
  }

  @Post('user/create')
  create(
    @Body(new ZodValidationPipe(UserCreateSchema)) dto: UserCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UserDto> {
    return this.userService.create(dto, operator, req.ip ?? '');
  }

  @Post('user/update')
  update(
    @Body(new ZodValidationPipe(UserUpdateSchema)) dto: UserUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UserDto> {
    return this.userService.update(dto, operator, req.ip ?? '');
  }

  @Post('user/reset-password')
  resetPassword(
    @Body(new ZodValidationPipe(UserResetPasswordSchema)) dto: UserResetPasswordDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.userService.resetPassword(dto, operator, req.ip ?? '');
  }

  @Post('user/toggle-status')
  toggleStatus(
    @Body(new ZodValidationPipe(UserIdSchema)) dto: UserIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UserDto> {
    return this.userService.toggleStatus(dto.id, operator, req.ip ?? '');
  }

  @Post('log/list')
  logList(
    @Body(new ZodValidationPipe(LogListQuerySchema)) query: LogListQuery,
  ) {
    return this.logService.list(query);
  }
}
