import { Body, Controller, Post } from '@nestjs/common';
import {
  InventoryAdjustCreateSchema,
  InventoryRecordListQuerySchema,
  StockListQuerySchema,
  type InventoryAdjustCreateDto,
  type InventoryRecordListQuery,
  type StockListQuery,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../../common/security/auth-context.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import { InventoryQueryService } from './inventory-query.service.js';
import { InventoryAdjustService } from './inventory-adjust.service.js';

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly query: InventoryQueryService,
    private readonly adjust: InventoryAdjustService,
  ) {}

  @Post('stock/list')
  stockList(@Body(new ZodValidationPipe(StockListQuerySchema)) query: StockListQuery) {
    return this.query.stockList(query);
  }

  @Post('stock/warning-count')
  stockWarningCount() {
    return this.query.stockWarningCount();
  }

  @Post('records/list')
  recordList(@Body(new ZodValidationPipe(InventoryRecordListQuerySchema)) query: InventoryRecordListQuery) {
    return this.query.recordList(query);
  }

  @Post('adjust/create')
  adjustCreate(
    @Body(new ZodValidationPipe(InventoryAdjustCreateSchema)) dto: InventoryAdjustCreateDto,
    @CurrentUser() operator: AuthUser,

  ) {
    return this.adjust.create(dto, operator);
  }
}
