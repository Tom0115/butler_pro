import { Body, Controller, Post } from '@nestjs/common';
import {
  RangeQuerySchema,
  InventorySummaryQuerySchema,
  SalesReportQuerySchema,
  type InventorySummaryQuery,
  type RangeQuery,
  type SalesReportQueryDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { ReportService } from './report.service.js';

/** 报表端点（3.6/3.7）：全部 report.view；成本/毛利数字服务端按 report.profit 过滤（铁律 12） */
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
  salesReport(
    @Body(new ZodValidationPipe(SalesReportQuerySchema)) dto: SalesReportQueryDto,
    @CurrentUser() operator: JwtUserPayload,
  ) {
    const canSeeProfit = (operator.permissions ?? []).includes('report.profit');
    return this.report.salesReport(dto, dto.groupBy, canSeeProfit);
  }

  @Post('purchase')
  @RequirePermissions('report.view')
  purchaseReport(@Body(new ZodValidationPipe(RangeQuerySchema)) dto: RangeQuery) {
    return this.report.purchaseReport(dto);
  }

  @Post('dashboard')
  @RequirePermissions('dashboard')
  dashboard(@CurrentUser() operator: JwtUserPayload) {
    const canSeeProfit = (operator.permissions ?? []).includes('report.profit');
    return this.report.dashboard(canSeeProfit);
  }
}
