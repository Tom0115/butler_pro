import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  SalesCancelSchema,
  SalesCreateSchema,
  SalesExecuteSchema,
  SalesIdSchema,
  SalesListQuerySchema,
  SalesUpdateSchema,
  type SalesCancelDto,
  type SalesCreateDto,
  type SalesExecuteDto,
  type SalesIdDto,
  type SalesListQuery,
  type SalesUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { SaleService } from './sale.service.js';

/**
 * 销售端点（3.3）：
 * 查看与开单/执行出库 = sale.pos；作废 = sale.void（铁律 10 仅管理员）。
 * 成本快照字段按 product.cost 角色过滤输出（服务层）。
 */
@Controller('sale')
export class SaleController {
  constructor(private readonly sale: SaleService) {}

  @Post('list')
  @RequirePermissions('sale.pos')
  salesList(@Body(new ZodValidationPipe(SalesListQuerySchema)) query: SalesListQuery) {
    return this.sale.list(query);
  }

  @Post('detail')
  @RequirePermissions('sale.pos')
  salesDetail(
    @Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto,
    @CurrentUser() operator: JwtUserPayload,
  ) {
    return this.sale.detail(dto.id, (operator.permissions ?? []).includes('product.cost'));
  }

  @Post('create')
  @RequirePermissions('sale.pos')
  salesCreate(
    @Body(new ZodValidationPipe(SalesCreateSchema)) dto: SalesCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.create(dto, operator, req.ip ?? '');
  }

  @Post('execute')
  @RequirePermissions('sale.pos')
  salesExecute(
    @Body(new ZodValidationPipe(SalesExecuteSchema)) dto: SalesExecuteDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.execute(dto, operator, req.ip ?? '');
  }

  @Post('update')
  @RequirePermissions('sale.pos')
  salesUpdate(
    @Body(new ZodValidationPipe(SalesUpdateSchema)) dto: SalesUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.update(dto, operator, req.ip ?? '');
  }

  @Post('cancel')
  @RequirePermissions('sale.void')
  salesCancel(
    @Body(new ZodValidationPipe(SalesCancelSchema)) dto: SalesCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.cancel(dto, operator, req.ip ?? '');
  }
}
