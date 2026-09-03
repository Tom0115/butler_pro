import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  PurchaseIdSchema,
  type PurchaseIdDto,
  PurchaseReturnCancelSchema,
  PurchaseReturnCreateSchema,
  PurchaseReturnListQuerySchema,
  type PurchaseReturnCancelDto,
  type PurchaseReturnCreateDto,
  type PurchaseReturnListQuery,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PurchaseReturnService } from './purchase-return.service.js';

/** 采购退货端点（3.2）：查看/创建 = purchase.manage；作废 = sale.void（铁律 10） */
@Controller('purchase')
export class PurchaseReturnController {
  constructor(private readonly purchaseReturn: PurchaseReturnService) {}

  // ---------------- 采购退货 ----------------

  @Post('return/list')
  @RequirePermissions('purchase.view')
  purchaseReturnList(
    @Body(new ZodValidationPipe(PurchaseReturnListQuerySchema)) query: PurchaseReturnListQuery,
  ) {
    return this.purchaseReturn.list(query);
  }

  @Post('return/detail')
  @RequirePermissions('purchase.view')
  purchaseReturnDetail(@Body(new ZodValidationPipe(PurchaseIdSchema)) dto: PurchaseIdDto) {
    return this.purchaseReturn.detail(dto.id);
  }

  @Post('return/create')
  @RequirePermissions('purchase.manage')
  purchaseReturnCreate(
    @Body(new ZodValidationPipe(PurchaseReturnCreateSchema)) dto: PurchaseReturnCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchaseReturn.create(dto, operator, req.ip ?? '');
  }

  @Post('return/cancel')
  @RequirePermissions('sale.void')
  purchaseReturnCancel(
    @Body(new ZodValidationPipe(PurchaseReturnCancelSchema)) dto: PurchaseReturnCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchaseReturn.cancel(dto, operator, req.ip ?? '');
  }
}
