import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  InventoryRecordListQuerySchema,
  PageQuerySchema,
  StocktakeCancelSchema,
  StocktakeConfirmSchema,
  StocktakeCreateSchema,
  StocktakeIdSchema,
  StocktakeSaveActualSchema,
  StockWarningListQuerySchema,
  type InventoryRecordListQuery,
  type PageQuery,
  type StocktakeCancelDto,
  type StocktakeConfirmDto,
  type StocktakeCreateDto,
  type StocktakeIdDto,
  type StocktakeSaveActualDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { InventoryService } from './inventory.service.js';
import { StocktakeService } from './stocktake.service.js';

/**
 * 库存端点（3.4）：流水/预警查看 = inventory.view；
 * 盘点发起与录实盘 = inventory.stocktake；盘点确认 = inventory.adjust（管理员）。
 * schema 一律取自 api-contracts（铁律 6），本地不散写。
 */
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly stocktake: StocktakeService,
  ) {}

  @Post('records/list')
  @RequirePermissions('inventory.view')
  recordList(@Body(new ZodValidationPipe(InventoryRecordListQuerySchema)) query: InventoryRecordListQuery) {
    return this.inventory.recordList(query);
  }

  @Post('warning/list')
  @RequirePermissions('inventory.view')
  warningList(@Body(new ZodValidationPipe(StockWarningListQuerySchema)) body: { type?: 'low' | 'high' }) {
    return this.inventory.warningList(body?.type);
  }

  @Post('stocktake/list')
  @RequirePermissions('inventory.stocktake')
  stocktakeList(@Body(new ZodValidationPipe(PageQuerySchema)) query: PageQuery) {
    return this.stocktake.list(query);
  }

  @Post('stocktake/detail')
  @RequirePermissions('inventory.stocktake')
  stocktakeDetail(@Body(new ZodValidationPipe(StocktakeIdSchema)) dto: StocktakeIdDto) {
    return this.stocktake.detail(dto.id);
  }

  @Post('stocktake/create')
  @RequirePermissions('inventory.stocktake')
  stocktakeCreate(
    @Body(new ZodValidationPipe(StocktakeCreateSchema)) dto: StocktakeCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.stocktake.create(dto, operator, req.ip ?? '');
  }

  @Post('stocktake/save-actual')
  @RequirePermissions('inventory.stocktake')
  stocktakeSaveActual(
    @Body(new ZodValidationPipe(StocktakeSaveActualSchema)) dto: StocktakeSaveActualDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.stocktake.saveActual(dto, operator, req.ip ?? '');
  }

  @Post('stocktake/confirm')
  @RequirePermissions('inventory.adjust')
  stocktakeConfirm(
    @Body(new ZodValidationPipe(StocktakeConfirmSchema)) dto: StocktakeConfirmDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.stocktake.confirm(dto, operator, req.ip ?? '');
  }

  @Post('stocktake/cancel')
  @RequirePermissions('inventory.stocktake')
  stocktakeCancel(
    @Body(new ZodValidationPipe(StocktakeCancelSchema)) dto: StocktakeCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.stocktake.cancel(dto, operator, req.ip ?? '');
  }
}
