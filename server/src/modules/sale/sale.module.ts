import { Module } from '@nestjs/common';
import { SaleController } from './sale.controller.js';
import { SaleService } from './order/sale.service.js';
import { SaleQueryService } from './order/sale-query.service.js';
import { SaleHoldService } from './order/sale-hold.service.js';
import { SaleOutboundService } from './order/sale-outbound.service.js';
import { SaleReturnService } from './return/sale-return.service.js';
import { SaleReturnQueryService } from './return/sale-return-query.service.js';
import { InventoryModule } from '../inventory/inventory.module.js';

@Module({
  imports: [InventoryModule],
  controllers: [SaleController],
  providers: [SaleService, SaleQueryService, SaleHoldService, SaleReturnService, SaleReturnQueryService, SaleOutboundService],
})
export class SaleModule {}
