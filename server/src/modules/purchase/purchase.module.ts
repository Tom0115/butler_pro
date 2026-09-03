import { Module } from '@nestjs/common';
import { PurchaseController } from './purchase.controller.js';
import { PurchaseService } from './purchase.service.js';
import { PurchaseReturnService } from './purchase-return.service.js';
import { PurchaseInboundService } from './purchase-inbound.service.js';
import { PurchaseReturnController } from './purchase-return.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';

@Module({
  imports: [InventoryModule],
  controllers: [PurchaseController, PurchaseReturnController],
  providers: [PurchaseService, PurchaseReturnService, PurchaseInboundService],
})
export class PurchaseModule {}
