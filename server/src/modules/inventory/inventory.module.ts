import { Module } from '@nestjs/common';
import { InventoryService } from './stock/inventory.service.js';
import { StocktakeService } from './stocktake/stocktake.service.js';
import { InventoryAdjustService } from './stock/inventory-adjust.service.js';
import { InventoryController } from './inventory.controller.js';
import { SystemModule } from '../system/system.module.js';

/**
 * 库存模块（规则 B1：库存唯一入口）。
 * 采购/销售/商品（期初）等模块通过导入本模块获取 InventoryService，
 * 本模块不依赖任何业务模块——依赖方向为 业务模块 → inventory → prisma。
 */
@Module({
  imports: [SystemModule],
  controllers: [InventoryController],
  providers: [InventoryService, StocktakeService, InventoryAdjustService],
  exports: [InventoryService],
})
export class InventoryModule {}
