import { Body, Controller, Post } from '@nestjs/common';
import {
  InventorySummaryQuerySchema,
  SalesReportQuerySchema,
  type InventorySummaryQuery,
  type SalesReportQueryDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { ReportService } from './report.service.js';


@Controller('report')
export class ReportController {
  constructor(private readonly report: ReportService) {}

  @Post('inventory-summary')
  inventorySummary(
    @Body(new ZodValidationPipe(InventorySummaryQuerySchema)) dto: InventorySummaryQuery,
  ) {
    return this.report.inventorySummary(dto, dto.categoryId);
  }

  @Post('sales')
  salesReport(@Body(new ZodValidationPipe(SalesReportQuerySchema)) dto: SalesReportQueryDto) {
    return this.report.salesReport(dto, dto.groupBy);
  }

  @Post('dashboard')
  dashboard() {
    return this.report.dashboard();
  }
}
