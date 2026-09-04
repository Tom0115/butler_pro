import { Module } from '@nestjs/common';
import { FundController } from './fund.controller.js';
import { FundService } from './fund.service.js';
import { FundBalanceService } from './fund-balance.service.js';
import { FundLedgerService } from './fund-ledger.service.js';
import { SystemModule } from '../system/system.module.js';

/**
 * 资金模块分工：FundService = 收付款流水 CRUD；FundLedgerService = 记账唯一入口 +
 * FIFO 重算（导出给销售/采购等业务模块在事务内调用）；FundBalanceService = 余额推导与往来下钻。
 */
@Module({
  imports: [SystemModule],
  controllers: [FundController],
  providers: [FundService, FundBalanceService, FundLedgerService],
  exports: [FundLedgerService],
})
export class FundModule {}
