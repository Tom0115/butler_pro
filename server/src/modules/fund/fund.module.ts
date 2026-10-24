import { Module } from '@nestjs/common';
import { FundController } from './fund.controller.js';
import { FundService } from './fund.service.js';
import { FundLedgerService } from './fund-ledger.service.js';
import { FundOpeningService } from './fund-opening.service.js';

/** 资金往来域（2026-10-13 客户往来账）：收款单客户级事实，不做单据核销；
 *  余额全流水推导零存储。PrismaModule/OperationLog 经全局模块可达 */
@Module({
  controllers: [FundController],
  providers: [FundService, FundLedgerService, FundOpeningService],
  exports: [FundService, FundLedgerService],
})
export class FundModule {}
