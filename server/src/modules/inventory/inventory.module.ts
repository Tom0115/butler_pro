import { Module } from '@nestjs/common';
import { InventoryAdjustService } from './inventory-adjust.service.js';
import { InventoryQueryService } from './inventory-query.service.js';
import { InventoryController } from './inventory.controller.js';
import { SystemModule } from '../system/system.module.js';

@Module({
  imports: [SystemModule],
  controllers: [InventoryController],
  providers: [InventoryQueryService, InventoryAdjustService],
})
export class InventoryModule {}
