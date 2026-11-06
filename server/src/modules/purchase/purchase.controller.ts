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
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PurchaseService } from './purchase.service.js';

// 采购进货端点：查看/开单/编辑/作废全部登录即可用（2026-11-02 起无权限码）；进货金额即成本信息，作废靠 operation_logs 留痕。
@Controller('purchase')
export class PurchaseController {
  constructor(private readonly purchase: PurchaseService) {}

  @Post('list')
  purchaseList(@Body(new ZodValidationPipe(PurchaseListQuerySchema)) query: PurchaseListQuery) {
    return this.purchase.list(query);
  }

  @Post('detail')
  purchaseDetail(@Body(new ZodValidationPipe(PurchaseIdSchema)) dto: PurchaseIdDto) {
    return this.purchase.detail(dto.id);
  }

  @Post('create')
  @Idempotent()
  purchaseCreate(
    @Body(new ZodValidationPipe(PurchaseCreateSchema)) dto: PurchaseCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.create(dto, operator, req.ip ?? '');
  }

  @Post('update')
  @Idempotent()
  purchaseUpdate(
    @Body(new ZodValidationPipe(PurchaseUpdateSchema)) dto: PurchaseUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.update(dto, operator, req.ip ?? '');
  }

  @Post('cancel')
  @Idempotent()
  purchaseCancel(
    @Body(new ZodValidationPipe(PurchaseCancelSchema)) dto: PurchaseCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.purchase.cancel(dto, operator, req.ip ?? '');
  }

  // 最近进货价参考（进货开单录价参考）：纯事实查询不回写档案
  @Post('last-price')
  purchaseLastPrice(
    @Body(new ZodValidationPipe(PurchaseLastPriceQuerySchema)) query: PurchaseLastPriceQuery,
  ) {
    return this.purchase.lastPrice(query);
  }
}


