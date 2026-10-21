import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  PurchaseCancelSchema,
  PurchaseCreateSchema,
  PurchaseIdSchema,
  PurchaseLastPriceQuerySchema,
  PurchaseListQuerySchema,
  PurchaseUpdateSchema,
  type PurchaseCancelDto,
  type PurchaseCreateDto,
  type PurchaseIdDto,
  type PurchaseLastPriceQuery,
  type PurchaseListQuery,
  type PurchaseUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../common/idempotency/idempotency.decorator.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PurchaseService } from './purchase.service.js';

/**
 * 采购进货端点（2026-10-13 最小回归）：
 * 查看与开单/编辑/作废 = purchase.view / purchase.manage（权限矩阵两码均仅管理员——
 * 进货金额即成本信息，店员默认不开放；作废随 manage，管理员可配即管理员可作废）。
 */
@Controller('purchase')
export class PurchaseController {
  constructor(private readonly purchase: PurchaseService) {}

  @Post('list')
  @RequirePermissions('purchase.view')
  purchaseList(@Body(new ZodValidationPipe(PurchaseListQuerySchema)) query: PurchaseListQuery) {
    return this.purchase.list(query);
  }

  @Post('detail')
  @RequirePermissions('purchase.view')
  purchaseDetail(@Body(new ZodValidationPipe(PurchaseIdSchema)) dto: PurchaseIdDto) {
    return this.purchase.detail(dto.id);
  }

  @Post('create')
  @Idempotent()
  @RequirePermissions('purchase.manage')
  purchaseCreate(
    @Body(new ZodValidationPipe(PurchaseCreateSchema)) dto: PurchaseCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.create(dto, operator, req.ip ?? '');
  }

  @Post('update')
  @RequirePermissions('purchase.manage')
  purchaseUpdate(
    @Body(new ZodValidationPipe(PurchaseUpdateSchema)) dto: PurchaseUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.update(dto, operator, req.ip ?? '');
  }

  @Post('cancel')
  @RequirePermissions('purchase.manage')
  purchaseCancel(
    @Body(new ZodValidationPipe(PurchaseCancelSchema)) dto: PurchaseCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.cancel(dto, operator, req.ip ?? '');
  }

  /** 最近进货价参考（进货开单录价参考）：纯事实查询不回写档案 */
  @Post('last-price')
  @RequirePermissions('purchase.view')
  purchaseLastPrice(
    @Body(new ZodValidationPipe(PurchaseLastPriceQuerySchema)) query: PurchaseLastPriceQuery,
  ) {
    return this.purchase.lastPrice(query);
  }
}


