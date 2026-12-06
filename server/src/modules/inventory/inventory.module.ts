import { Module } from '@nestjs/common';
import { InventoryAdjustService } from './inventory-adjust.service.js';
import { InventoryQueryService } from './inventory-query.service.js';
import { InventoryController } from './inventory.controller.js';

@Module({
  controllers: [InventoryController],
  providers: [InventoryQueryService, InventoryAdjustService],
})
export class InventoryModule {}
