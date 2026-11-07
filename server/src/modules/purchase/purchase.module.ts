import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PurchaseController } from './purchase.controller.js';
import { PurchaseService } from './purchase.service.js';


@Module({
  imports: [InventoryModule],
  controllers: [PurchaseController],
  providers: [PurchaseService],
})
export class PurchaseModule {}
