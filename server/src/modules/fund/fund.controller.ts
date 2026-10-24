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
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { FundService } from './fund.service.js';
import { FundLedgerService } from './fund-ledger.service.js';
import { FundOpeningService } from './fund-opening.service.js';

/**
 * 资金往来端点（2026-10-13 客户往来账；2026-10-15 页面化 + 上生产补齐）：
 * 查看与录收款/编辑 = fund.view / fund.manage（店员同权——录款的人就是知道钱的人）；
 * 作废收款 = fund.void（仅管理员——作废影响客户余额，需谨慎）；
 * 期初欠款 = fund.opening（仅管理员——存量老账建账影响余额起点，建账敏感操作）。
 */
@Controller('fund')
export class FundController {
  constructor(
    private readonly fund: FundService,
    private readonly ledger: FundLedgerService,
    private readonly opening: FundOpeningService,
  ) {}

  @Post('payment/create')
  @Idempotent()
  @RequirePermissions('fund.manage')
  paymentCreate(
    @Body(new ZodValidationPipe(PaymentCreateSchema)) dto: PaymentCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentCreate(dto, operator, req.ip ?? '');
  }

  @Post('payment/update')
  @RequirePermissions('fund.manage')
  paymentUpdate(
    @Body(new ZodValidationPipe(PaymentUpdateSchema)) dto: PaymentUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.fund.paymentUpdate(dto, operator, req.ip ?? '');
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

  @Post('payment/detail')
  @RequirePermissions('fund.view')
  paymentDetail(@Body(new ZodValidationPipe(PaymentIdSchema)) dto: PaymentIdDto) {
    return this.fund.paymentDetail(dto.id);
  }

  @Post('customer-ledger')
  @RequirePermissions('fund.view')
  customerLedger(@Body(new ZodValidationPipe(FundLedgerQuerySchema)) query: FundLedgerQuery) {
    return this.ledger.customerLedger(query);
  }

  @Post('customer-statement')
  @RequirePermissions('fund.view')
  customerStatement(@Body(new ZodValidationPipe(FundStatementQuerySchema)) query: FundStatementQuery) {
    return this.ledger.customerStatement(query);
  }

  @Post('opening/create')
  @Idempotent()
  @RequirePermissions('fund.opening')
  openingCreate(
    @Body(new ZodValidationPipe(OpeningDebtCreateSchema)) dto: OpeningDebtCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.opening.openingCreate(dto, operator, req.ip ?? '');
  }

  @Post('opening/cancel')
  @RequirePermissions('fund.opening')
  openingCancel(
    @Body(new ZodValidationPipe(OpeningDebtCancelSchema)) dto: OpeningDebtCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.opening.openingCancel(dto, operator, req.ip ?? '');
  }

  @Post('opening/list')
  @RequirePermissions('fund.view')
  openingList(@Body(new ZodValidationPipe(OpeningDebtListQuerySchema)) query: OpeningDebtListQuery) {
    return this.opening.openingList(query);
  }
}


