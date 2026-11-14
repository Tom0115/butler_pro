import { Body, Controller, Post } from '@nestjs/common';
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
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PurchaseService } from './purchase.service.js';

@Controller('purchase')
export class PurchaseController {
  constructor(private readonly purchase: PurchaseService) {}

  @Post('list')
  purchaseList(@Body(new ZodValidationPipe(PurchaseListQuerySchema)) query: PurchaseListQuery) {
    return this.purchase.list(query);
  }

  @Post('detail')
  purchaseDetail(@Body(new ZodValidationPipe(PurchaseIdSchema)) dto: PurchaseIdDto) {
    return this.purchase.detail(BigInt(dto.id));
  }

  @Post('create')
  purchaseCreate(
    @Body(new ZodValidationPipe(PurchaseCreateSchema)) dto: PurchaseCreateDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.purchase.create(dto, operator);
  }

  @Post('update')
  purchaseUpdate(
    @Body(new ZodValidationPipe(PurchaseUpdateSchema)) dto: PurchaseUpdateDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.purchase.update(dto, operator);
  }

  @Post('cancel')
  purchaseCancel(
    @Body(new ZodValidationPipe(PurchaseCancelSchema)) dto: PurchaseCancelDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.purchase.cancel(dto, operator);
  }

  @Post('last-price')
  purchaseLastPrice(
    @Body(new ZodValidationPipe(PurchaseLastPriceQuerySchema)) query: PurchaseLastPriceQuery,
  ) {
    return this.purchase.lastPrice(query);
  }
}
