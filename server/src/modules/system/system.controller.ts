import { Body, Controller, Post } from '@nestjs/common';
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
import { CurrentUser } from '../../common/security/auth-context.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import { UserService } from './user/user.service.js';
import { UserQueryService } from './user/user-query.service.js';
import { LogQueryService } from './log/log-query.service.js';

@Controller('system')
export class SystemController {
  constructor(
    private readonly userService: UserService,
    private readonly userQueryService: UserQueryService,
    private readonly logQueryService: LogQueryService,
  ) {}

  @Post('user/list')
  userList(@Body(new ZodValidationPipe(UserListQuerySchema)) query: UserListQuery) {
    return this.userQueryService.list(query);
  }

  @Post('user/create')
  create(
    @Body(new ZodValidationPipe(UserCreateSchema)) dto: UserCreateDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<UserDto> {
    return this.userService.create(dto, operator);
  }

  @Post('user/update')
  update(
    @Body(new ZodValidationPipe(UserUpdateSchema)) dto: UserUpdateDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<UserDto> {
    return this.userService.update(dto, operator);
  }

  @Post('user/reset-password')
  resetPassword(
    @Body(new ZodValidationPipe(UserResetPasswordSchema)) dto: UserResetPasswordDto,
    @CurrentUser() operator: AuthUser,
  ) {
    return this.userService.resetPassword(dto, operator);
  }

  @Post('user/toggle-status')
  toggleStatus(
    @Body(new ZodValidationPipe(UserIdSchema)) dto: UserIdDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<UserDto> {
    return this.userService.toggleStatus(dto.id, operator);
  }

  @Post('log/list')
  logList(@Body(new ZodValidationPipe(LogListQuerySchema)) query: LogListQuery) {
    return this.logQueryService.list(query);
  }
}
