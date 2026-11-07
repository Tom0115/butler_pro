import { Module } from '@nestjs/common';
import { InventoryService } from './stock/inventory.service.js';
import { StocktakeService } from './stocktake/stocktake.service.js';
import { InventoryAdjustService } from './stock/inventory-adjust.service.js';
import { InventoryController } from './inventory.controller.js';
import { SystemModule } from '../system/system.module.js';


@Module({
  imports: [SystemModule],
  controllers: [InventoryController],
  providers: [InventoryService, StocktakeService, InventoryAdjustService],
  exports: [InventoryService],
})
export class InventoryModule {}
