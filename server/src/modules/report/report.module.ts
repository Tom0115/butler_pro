import { Module } from '@nestjs/common';
import { ReportController } from './report.controller.js';
import { ReportService } from './report.service.js';
import { SystemModule } from '../system/system.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';

@Module({
  imports: [SystemModule, InventoryModule],
  controllers: [ReportController],
  providers: [ReportService],
})
export class ReportModule {}
