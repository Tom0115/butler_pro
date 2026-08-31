import { Global, Module } from '@nestjs/common';
import { OperationLogService } from './operation-log.service.js';

/** 全局日志服务：auth / system 及后续业务模块共同使用 */
@Global()
@Module({
  providers: [OperationLogService],
  exports: [OperationLogService],
})
export class OperationLogModule {}
