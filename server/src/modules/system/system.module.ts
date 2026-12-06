import { Module } from '@nestjs/common';
import { UserService } from './user.service.js';
import { LogService } from './log.service.js';
import { SystemController } from './system.controller.js';

@Module({
  controllers: [SystemController],
  providers: [UserService, LogService],
})
export class SystemModule {}
