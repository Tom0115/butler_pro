import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  FundLedgerQuerySchema,
  FundStatementQuerySchema,
  OpeningDebtCancelSchema,
  OpeningDebtCreateSchema,
  OpeningDebtListQuerySchema,
  PaymentCancelSchema,
  PaymentCreateSchema,
  PaymentIdSchema,
  PaymentListQuerySchema,
  PaymentUpdateSchema,
  type FundLedgerQuery,
  type FundStatementQuery,
  type OpeningDebtCancelDto,
  type OpeningDebtCreateDto,
  type OpeningDebtListQuery,
  type PaymentCancelDto,
  type PaymentCreateDto,
  type PaymentIdDto,
  type PaymentListQuery,
  type PaymentUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../common/idempotency/idempotency.decorator.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { FundService } from './fund.service.js';
import { FundLedgerService } from './fund-ledger.service.js';
import { FundOpeningService } from './fund-opening.service.js';

// 资金往来端点：查看、录收款/编辑、作废收款、期初欠款建账全部登录即可用（2026-11-02 起无权限码）；作废与期初直接改余额，靠 operation_logs 留痕与状态机约束。
@Controller('fund')
export class FundController {
  constructor(
    private readonly fund: FundService,
    private readonly ledger: FundLedgerService,
    private readonly opening: FundOpeningService,
  ) {}

  @Post('payment/create')
  @Idempotent()
  paymentCreate(
    @Body(new ZodValidationPipe(PaymentCreateSchema)) dto: PaymentCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentCreate(dto, operator, req.ip ?? '');
  }

  @Post('payment/update')
  paymentUpdate(
    @Body(new ZodValidationPipe(PaymentUpdateSchema)) dto: PaymentUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentUpdate(dto, operator, req.ip ?? '');
  }

  @Post('payment/cancel')
  paymentCancel(
    @Body(new ZodValidationPipe(PaymentCancelSchema)) dto: PaymentCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentCancel(dto, operator, req.ip ?? '');
  }

  @Post('payment/list')
  paymentList(@Body(new ZodValidationPipe(PaymentListQuerySchema)) query: PaymentListQuery) {
    return this.fund.paymentList(query);
  }

  @Post('payment/detail')
  paymentDetail(@Body(new ZodValidationPipe(PaymentIdSchema)) dto: PaymentIdDto) {
    return this.fund.paymentDetail(dto.id);
  }

  @Post('customer-ledger')
  customerLedger(@Body(new ZodValidationPipe(FundLedgerQuerySchema)) query: FundLedgerQuery) {
    return this.ledger.customerLedger(query);
  }

  @Post('customer-statement')
  customerStatement(@Body(new ZodValidationPipe(FundStatementQuerySchema)) query: FundStatementQuery) {
    return this.ledger.customerStatement(query);
  }

  @Post('opening/create')
  @Idempotent()
  openingCreate(
    @Body(new ZodValidationPipe(OpeningDebtCreateSchema)) dto: OpeningDebtCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.opening.openingCreate(dto, operator, req.ip ?? '');
  }

  @Post('opening/cancel')
  openingCancel(
    @Body(new ZodValidationPipe(OpeningDebtCancelSchema)) dto: OpeningDebtCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.opening.openingCancel(dto, operator, req.ip ?? '');
  }

  @Post('opening/list')
  openingList(@Body(new ZodValidationPipe(OpeningDebtListQuerySchema)) query: OpeningDebtListQuery) {
    return this.opening.openingList(query);
  }
}


