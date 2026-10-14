import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  FundLedgerQuerySchema,
  PaymentCancelSchema,
  PaymentCreateSchema,
  PaymentListQuerySchema,
  type FundLedgerQuery,
  type PaymentCancelDto,
  type PaymentCreateDto,
  type PaymentListQuery,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { FundService } from './fund.service.js';

/**
 * 资金往来端点（2026-10-13 客户往来账）：
 * 查看与录收款 = fund.view / fund.manage（店员同权——录款的人就是知道钱的人）；
 * 作废收款 = fund.void（仅管理员——作废影响客户余额，需谨慎）。
 */
@Controller('fund')
export class FundController {
  constructor(private readonly fund: FundService) {}

  @Post('payment/create')
  @RequirePermissions('fund.manage')
  paymentCreate(
    @Body(new ZodValidationPipe(PaymentCreateSchema)) dto: PaymentCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentCreate(dto, operator, req.ip ?? '');
  }

  @Post('payment/cancel')
  @RequirePermissions('fund.void')
  paymentCancel(
    @Body(new ZodValidationPipe(PaymentCancelSchema)) dto: PaymentCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentCancel(dto, operator, req.ip ?? '');
  }

  @Post('payment/list')
  @RequirePermissions('fund.view')
  paymentList(@Body(new ZodValidationPipe(PaymentListQuerySchema)) query: PaymentListQuery) {
    return this.fund.paymentList(query);
  }

  @Post('customer-ledger')
  @RequirePermissions('fund.view')
  customerLedger(@Body(new ZodValidationPipe(FundLedgerQuerySchema)) query: FundLedgerQuery) {
    return this.fund.customerLedger(query);
  }
}
