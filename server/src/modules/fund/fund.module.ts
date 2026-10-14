import { Module } from '@nestjs/common';
import { FundController } from './fund.controller.js';
import { FundService } from './fund.service.js';

/** 资金往来域（2026-10-13 客户往来账）：收款单客户级事实，不做单据核销；
 *  余额全流水推导零存储。PrismaModule/OperationLog 经全局模块可达 */
@Module({
  controllers: [FundController],
  providers: [FundService],
  exports: [FundService],
})
export class FundModule {}
