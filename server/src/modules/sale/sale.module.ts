import { Module } from '@nestjs/common';
import { SaleController } from './sale.controller.js';
import { SaleService } from './sale.service.js';
import { SaleQueryService } from './sale-query.service.js';
import { SaleHoldService } from './sale-hold.service.js';
import { SaleOutboundService } from './sale-outbound.service.js';
import { SaleReturnService } from './sale-return.service.js';
import { SaleReturnQueryService } from './sale-return-query.service.js';
import { InventoryModule } from '../inventory/inventory.module.js';

@Module({
  imports: [InventoryModule],
  controllers: [SaleController],
  providers: [SaleService, SaleQueryService, SaleHoldService, SaleReturnService, SaleReturnQueryService, SaleOutboundService],
})
export class SaleModule {}
