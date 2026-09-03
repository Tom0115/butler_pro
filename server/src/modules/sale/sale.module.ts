import { Module } from '@nestjs/common';
import { SaleController } from './sale.controller.js';
import { SaleService } from './sale.service.js';
import { SaleOutboundService } from './sale-outbound.service.js';
import { SaleReturnService } from './sale-return.service.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { FundModule } from '../fund/fund.module.js';

@Module({
  imports: [InventoryModule, FundModule],
  controllers: [SaleController],
  providers: [SaleService, SaleReturnService, SaleOutboundService],
})
export class SaleModule {}
