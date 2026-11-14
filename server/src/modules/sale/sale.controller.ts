import { Body, Controller, Post } from '@nestjs/common';
import {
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
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { SaleService } from './order/sale.service.js';
import { SaleQueryService } from './order/sale-query.service.js';
import { SaleReturnService } from './return/sale-return.service.js';
import { SaleReturnQueryService } from './return/sale-return-query.service.js';

@Controller('sale')
export class SaleController {
  constructor(
    private readonly sale: SaleService,
    private readonly saleQuery: SaleQueryService,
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
    return this.saleQuery.detail(BigInt(dto.id));
  }

  @Post('create')
  salesCreate(
    @Body(new ZodValidationPipe(SalesCreateSchema)) dto: SalesCreateDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.sale.create(dto, operator);
  }

  @Post('update')
  salesUpdate(
    @Body(new ZodValidationPipe(SalesUpdateSchema)) dto: SalesUpdateDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.sale.update(dto, operator);
  }

  @Post('cancel')
  salesCancel(
    @Body(new ZodValidationPipe(SalesCancelSchema)) dto: SalesCancelDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.sale.cancel(dto, operator);
  }

  @Post('invoice-update')
  salesInvoiceUpdate(
    @Body(new ZodValidationPipe(SalesInvoiceUpdateSchema)) dto: SalesInvoiceUpdateDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.sale.invoiceUpdate(dto, operator);
  }

  @Post('invoice-sheet')
  salesInvoiceSheet(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleQuery.invoiceSheet(dto.id);
  }

  @Post('mark-printed')
  salesMarkPrinted(
    @Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.sale.markPrinted(dto.id, operator);
  }

  @Post('return/list')
  saleReturnList(
    @Body(new ZodValidationPipe(SaleReturnListQuerySchema)) query: SaleReturnListQuery,
  ) {
    return this.saleReturnQuery.list(query);
  }

  @Post('return/detail')
  saleReturnDetail(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleReturnQuery.detail(BigInt(dto.id));
  }

  @Post('return/create')
  saleReturnCreate(
    @Body(new ZodValidationPipe(SaleReturnCreateSchema)) dto: SaleReturnCreateDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.saleReturn.create(dto, operator);
  }

  @Post('return/update')
  saleReturnUpdate(
    @Body(new ZodValidationPipe(SaleReturnUpdateSchema)) dto: SaleReturnUpdateDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.saleReturn.update(dto, operator);
  }

  @Post('return/cancel')
  saleReturnCancel(
    @Body(new ZodValidationPipe(SaleReturnCancelSchema)) dto: SaleReturnCancelDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.saleReturn.cancel(dto, operator);
  }

  @Post('return/operator-options')
  saleReturnOperatorOptions() {
    return this.saleReturnQuery.operatorOptions();
  }

  @Post('return/mark-printed')
  saleReturnMarkPrinted(
    @Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto,
    @CurrentUser() operator: JwtUserPayload,

  ) {
    return this.saleReturn.markPrinted(dto.id, operator);
  }
}
