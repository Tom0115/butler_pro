import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  SaleHoldIdSchema,
  SaleHoldSaveSchema,
  SaleReturnCancelSchema,
  SaleReturnCreateSchema,
  SaleReturnListQuerySchema,
  SaleReturnUpdateSchema,
  SalesCancelSchema,
  SalesCreateSchema,
  SalesIdSchema,
  SalesInvoiceUpdateSchema,
  SalesListQuerySchema,
  SalesUpdateSchema,
  SaleLastPriceQuerySchema,
  type SaleHoldIdDto,
  type SaleHoldSaveDto,
  type SaleLastPriceQuery,
  type SaleReturnCancelDto,
  type SaleReturnCreateDto,
  type SaleReturnListQuery,
  type SaleReturnUpdateDto,
  type SalesCancelDto,
  type SalesCreateDto,
  type SalesIdDto,
  type SalesInvoiceUpdateDto,
  type SalesListQuery,
  type SalesUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../common/idempotency/idempotency.decorator.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { SaleService } from './order/sale.service.js';
import { SaleQueryService } from './order/sale-query.service.js';
import { SaleHoldService } from './order/sale-hold.service.js';
import { SaleReturnService } from './return/sale-return.service.js';
import { SaleReturnQueryService } from './return/sale-return-query.service.js';


@Controller('sale')
export class SaleController {
  constructor(
    private readonly sale: SaleService,
    private readonly saleQuery: SaleQueryService,
    private readonly hold: SaleHoldService,
    private readonly saleReturn: SaleReturnService,
    private readonly saleReturnQuery: SaleReturnQueryService,
  ) {}

  @Post('list')
  salesList(@Body(new ZodValidationPipe(SalesListQuerySchema)) query: SalesListQuery) {
    return this.saleQuery.list(query);
  }


  @Post('creator-options')
  salesCreatorOptions() {
    return this.saleQuery.creatorOptions();
  }



  @Post('last-price')
  saleLastPrice(
    @Body(new ZodValidationPipe(SaleLastPriceQuerySchema)) query: SaleLastPriceQuery,
  ) {
    return this.saleQuery.lastPrice(query);
  }

  @Post('detail')
  salesDetail(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleQuery.detail(dto.id);
  }


  @Post('create')
  @Idempotent()
  salesCreate(
    @Body(new ZodValidationPipe(SalesCreateSchema)) dto: SalesCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.create(dto, operator, req.ip ?? '');
  }



  @Post('hold/create')
  holdCreate(
    @Body(new ZodValidationPipe(SaleHoldSaveSchema)) dto: SaleHoldSaveDto,
    @CurrentUser() operator: JwtUserPayload,
  ) {
    return this.hold.save(dto, operator);
  }

  @Post('hold/list')
  holdList() {
    return this.hold.list();
  }

  @Post('hold/take')
  holdTake(@Body(new ZodValidationPipe(SaleHoldIdSchema)) dto: SaleHoldIdDto) {
    return this.hold.take(dto.id);
  }

  @Post('hold/delete')
  holdDelete(
    @Body(new ZodValidationPipe(SaleHoldIdSchema)) dto: SaleHoldIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.hold.remove(dto.id, operator, req.ip ?? '');
  }

  @Post('update')
  salesUpdate(
    @Body(new ZodValidationPipe(SalesUpdateSchema)) dto: SalesUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.update(dto, operator, req.ip ?? '');
  }

  @Post('cancel')
  salesCancel(
    @Body(new ZodValidationPipe(SalesCancelSchema)) dto: SalesCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.cancel(dto, operator, req.ip ?? '');
  }



  @Post('invoice-update')
  salesInvoiceUpdate(
    @Body(new ZodValidationPipe(SalesInvoiceUpdateSchema)) dto: SalesInvoiceUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.invoiceUpdate(dto, operator, req.ip ?? '');
  }

  @Post('invoice-sheet')
  salesInvoiceSheet(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleQuery.invoiceSheet(dto.id);
  }


  @Post('mark-printed')
  salesMarkPrinted(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.sale.markPrinted(dto.id);
  }



  @Post('return/list')
  saleReturnList(
    @Body(new ZodValidationPipe(SaleReturnListQuerySchema)) query: SaleReturnListQuery,
  ) {
    return this.saleReturnQuery.list(query);
  }

  @Post('return/detail')
  saleReturnDetail(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleReturnQuery.detail(dto.id);
  }

  @Post('return/create')
  @Idempotent()
  saleReturnCreate(
    @Body(new ZodValidationPipe(SaleReturnCreateSchema)) dto: SaleReturnCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.saleReturn.create(dto, operator, req.ip ?? '');
  }


  @Post('return/update')
  saleReturnUpdate(
    @Body(new ZodValidationPipe(SaleReturnUpdateSchema)) dto: SaleReturnUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.saleReturn.update(dto, operator, req.ip ?? '');
  }

  @Post('return/cancel')
  saleReturnCancel(
    @Body(new ZodValidationPipe(SaleReturnCancelSchema)) dto: SaleReturnCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.saleReturn.cancel(dto, operator, req.ip ?? '');
  }


  @Post('return/operator-options')
  saleReturnOperatorOptions() {
    return this.saleReturnQuery.operatorOptions();
  }


  @Post('return/mark-printed')
  saleReturnMarkPrinted(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleReturn.markPrinted(dto.id);
  }
}

