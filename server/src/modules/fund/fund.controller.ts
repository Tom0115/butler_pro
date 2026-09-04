import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  PayableFlowSchema,
  ReceivableFlowSchema,
  PaymentCreateSchema,
  PaymentDeleteSchema,
  PaymentListQuerySchema,
  PaymentUpdateSchema,
  type PaymentCreateDto,
  type PaymentDeleteDto,
  type PaymentListQuery,
  type PaymentUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { FundService } from './fund.service.js';
import { FundBalanceService } from './fund-balance.service.js';

/**
 * 资金端点（3.5）：查看/新增/编辑 = fund.pay；删除仅管理员 = sale.void（E4）。
 * 应收/应付查看 = fund.view。
 */
@Controller('fund')
export class FundController {
  constructor(
    private readonly fund: FundService,
    private readonly balance: FundBalanceService,
  ) {}

  @Post('payment/list')
  @RequirePermissions('fund.pay')
  paymentList(@Body(new ZodValidationPipe(PaymentListQuerySchema)) query: PaymentListQuery) {
    return this.fund.paymentList(query);
  }

  @Post('payment/create')
  @RequirePermissions('fund.pay')
  paymentCreate(
    @Body(new ZodValidationPipe(PaymentCreateSchema)) dto: PaymentCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentCreate(dto, operator, req.ip ?? '');
  }

  @Post('payment/update')
  @RequirePermissions('fund.pay')
  paymentUpdate(
    @Body(new ZodValidationPipe(PaymentUpdateSchema)) dto: PaymentUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentUpdate(dto, operator, req.ip ?? '');
  }

  @Post('payment/delete')
  @RequirePermissions('sale.void')
  paymentDelete(
    @Body(new ZodValidationPipe(PaymentDeleteSchema)) dto: PaymentDeleteDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentDelete(dto, operator, req.ip ?? '');
  }

  @Post('receivable/list')
  @RequirePermissions('fund.view')
  receivableList(@Body(new ZodValidationPipe(PaymentListQuerySchema.pick({ keyword: true }))) body: { keyword?: string }) {
    return this.balance.receivableList(body?.keyword);
  }

  @Post('payable/list')
  @RequirePermissions('fund.view')
  payableList(@Body(new ZodValidationPipe(PaymentListQuerySchema.pick({ keyword: true }))) body: { keyword?: string }) {
    return this.balance.payableList(body?.keyword);
  }

  @Post('receivable/flow')
  @RequirePermissions('fund.view')
  receivableFlow(@Body(new ZodValidationPipe(ReceivableFlowSchema)) body: { customerId: number }) {
    return this.balance.receivableFlow(body.customerId);
  }

  @Post('payable/flow')
  @RequirePermissions('fund.view')
  payableFlow(@Body(new ZodValidationPipe(PayableFlowSchema)) body: { supplierId: number }) {
    return this.balance.payableFlow(body.supplierId);
  }
}
