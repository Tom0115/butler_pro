import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  ConfirmReceiptSchema,
  DirectInboundSchema,
  PurchaseCancelSchema,
  PurchaseCreateSchema,
  PurchaseIdSchema,
  PurchaseListQuerySchema,
  PurchaseReturnCancelSchema,
  PurchaseReturnCreateSchema,
  PurchaseReturnListQuerySchema,
  PurchaseUpdateSchema,
  type ConfirmReceiptDto,
  type DirectInboundDto,
  type PurchaseCancelDto,
  type PurchaseCreateDto,
  type PurchaseIdDto,
  type PurchaseListQuery,
  type PurchaseReturnCancelDto,
  type PurchaseReturnCreateDto,
  type PurchaseReturnListQuery,
  type PurchaseUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PurchaseService } from './purchase.service.js';
import { PurchaseReturnService } from './purchase-return.service.js';

/**
 * 采购端点（3.2）：
 * 查看 = purchase.view；开单/编辑/入库确认/免单直入 = purchase.manage（免单直入另需
 * inventory.adjust——管理员专属码，见权限矩阵）；取消 ≈ 作废，限 sale.void（铁律 10）。
 */
@Controller('purchase')
export class PurchaseController {
  constructor(
    private readonly purchase: PurchaseService,
    private readonly purchaseReturn: PurchaseReturnService,
  ) {}

  @Post('list')
  @RequirePermissions('purchase.view')
  list(@Body(new ZodValidationPipe(PurchaseListQuerySchema)) query: PurchaseListQuery) {
    return this.purchase.list(query);
  }

  @Post('detail')
  @RequirePermissions('purchase.view')
  detail(@Body(new ZodValidationPipe(PurchaseIdSchema)) dto: PurchaseIdDto) {
    return this.purchase.detail(dto.id);
  }

  @Post('create')
  @RequirePermissions('purchase.manage')
  create(
    @Body(new ZodValidationPipe(PurchaseCreateSchema)) dto: PurchaseCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.create(dto, operator, req.ip ?? '');
  }

  @Post('update')
  @RequirePermissions('purchase.manage')
  update(
    @Body(new ZodValidationPipe(PurchaseUpdateSchema)) dto: PurchaseUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.update(dto, operator, req.ip ?? '');
  }

  @Post('cancel')
  @RequirePermissions('sale.void')
  cancel(
    @Body(new ZodValidationPipe(PurchaseCancelSchema)) dto: PurchaseCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.cancel(dto, operator, req.ip ?? '');
  }

  @Post('confirm-receipt')
  @RequirePermissions('purchase.manage')
  confirmReceipt(
    @Body(new ZodValidationPipe(ConfirmReceiptSchema)) dto: ConfirmReceiptDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.confirmReceipt(dto, operator, req.ip ?? '');
  }

  @Post('direct-inbound')
  @RequirePermissions('purchase.manage', 'inventory.adjust')
  directInbound(
    @Body(new ZodValidationPipe(DirectInboundSchema)) dto: DirectInboundDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.directInbound(dto, operator, req.ip ?? '');
  }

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
