import { Global, Module } from '@nestjs/common';
import { OperationLogService } from '../../common/logger/operation-log.service.js';

@Global()
@Module({
  providers: [OperationLogService],
  exports: [OperationLogService],
})
export class OperationLogModule {}
