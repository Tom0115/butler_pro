import { Body, Controller, Post } from '@nestjs/common';
import {
  InventorySummaryQuerySchema,
  SalesReportQuerySchema,
  type InventorySummaryQuery,
  type SalesReportQueryDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '../auth/auth.decorators.js';
import { ReportService } from './report.service.js';

/** 报表端点（3.6/3.7）：全部 report.view；2026-10-04 精简：采购报表/毛利过滤随域退役 */
@Controller('report')
export class ReportController {
  constructor(private readonly report: ReportService) {}

  @Post('inventory-summary')
  @RequirePermissions('report.view')
  inventorySummary(
    @Body(new ZodValidationPipe(InventorySummaryQuerySchema)) dto: InventorySummaryQuery,
  ) {
    return this.report.inventorySummary(dto, dto.categoryId);
  }

  @Post('sales')
  @RequirePermissions('report.view')
  salesReport(@Body(new ZodValidationPipe(SalesReportQuerySchema)) dto: SalesReportQueryDto) {
    return this.report.salesReport(dto, dto.groupBy);
  }

  @Post('dashboard')
  @RequirePermissions('dashboard')
  dashboard() {
    return this.report.dashboard();
  }
}
