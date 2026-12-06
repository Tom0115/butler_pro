import { Module } from '@nestjs/common';
import { UserService } from './user/user.service.js';
import { UserQueryService } from './user/user-query.service.js';
import { LogService } from './log.service.js';
import { SystemController } from './system.controller.js';

@Module({
  controllers: [SystemController],
  providers: [UserService, UserQueryService, LogService],
})
export class SystemModule {}
