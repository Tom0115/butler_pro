import { Module } from '@nestjs/common';
import { OperationLogModule } from './operation-log.module.js';
import { UserService } from './user.service.js';
import { LogService } from './log.service.js';
import { SystemController } from './system.controller.js';

@Module({
  imports: [OperationLogModule],
  controllers: [SystemController],
  providers: [UserService, LogService],
})
export class SystemModule {}
