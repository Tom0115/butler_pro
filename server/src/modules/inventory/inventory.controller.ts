import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  InventoryAdjustCreateSchema,
  InventoryRecordListQuerySchema,
  StockListQuerySchema,
  StockWarningCountQuerySchema,
  type InventoryAdjustCreateDto,
  type InventoryRecordListQuery,
  type StockListQuery,
  type StockWarningCountQuery,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { InventoryService } from './stock/inventory.service.js';
import { InventoryAdjustService } from './stock/inventory-adjust.service.js';

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly adjust: InventoryAdjustService,
  ) {}

  @Post('stock/list')
  stockList(@Body(new ZodValidationPipe(StockListQuerySchema)) query: StockListQuery) {
    return this.inventory.stockList(query);
  }

  @Post('stock/warning-count')
  stockWarningCount(@Body(new ZodValidationPipe(StockWarningCountQuerySchema)) _query: StockWarningCountQuery) {
    return this.inventory.stockWarningCount();
  }

  @Post('records/list')
  recordList(@Body(new ZodValidationPipe(InventoryRecordListQuerySchema)) query: InventoryRecordListQuery) {
    return this.inventory.recordList(query);
  }

  @Post('adjust/create')
  adjustCreate(
    @Body(new ZodValidationPipe(InventoryAdjustCreateSchema)) dto: InventoryAdjustCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.adjust.create(dto, operator, req.ip ?? '');
  }
}
