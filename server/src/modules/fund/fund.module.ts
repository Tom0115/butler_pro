import { Module } from '@nestjs/common';
import { FundController } from './fund.controller.js';
import { FundService } from './fund.service.js';
import { FundLedgerService } from './fund-ledger.service.js';
import { FundOpeningService } from './fund-opening.service.js';


@Module({
  controllers: [FundController],
  providers: [FundService, FundLedgerService, FundOpeningService],
  exports: [FundService, FundLedgerService],
})
export class FundModule {}
