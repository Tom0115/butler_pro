import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PurchaseController } from './purchase.controller.js';
import { PurchaseService } from './purchase.service.js';

/** 采购进货域（2026-10-13 最小回归）：进货单开单即入库，库存写路径收口 B1
 *  （PrismaModule/OperationLog 经全局模块可达，同 SaleModule 惯例） */
@Module({
  imports: [InventoryModule],
  controllers: [PurchaseController],
  providers: [PurchaseService],
})
export class PurchaseModule {}
