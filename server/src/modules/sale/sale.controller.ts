import { Body, Controller, Post } from '@nestjs/common';
import {
  SaleReturnCancelSchema,
  SaleReturnCreateSchema,
  SaleReturnListQuerySchema,
  SaleReturnUpdateSchema,
  SalesCancelSchema,
  SalesCreateSchema,
  SalesDetailQuerySchema,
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
  type SalesDetailQueryDto,
  type SalesInvoiceUpdateDto,
  type SalesListQuery,
  type SalesUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.decorators.js';
import { SaleService } from './order/sale.service.js';
import { SaleQueryService } from './order/sale-query.service.js';
import { SaleReturnService } from './return/sale-return.service.js';
import { SaleReturnQueryService } from './return/sale-return-query.service.js';
import { toDbId } from '../../common/utils/wire-id.js';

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
  salesDetail(@Body(new ZodValidationPipe(SalesDetailQuerySchema)) dto: SalesDetailQueryDto) {
    return this.saleQuery.detail(toDbId(dto.id), undefined, dto.keyword);
  }

  @Post('create')
  salesCreate(
    @Body(new ZodValidationPipe(SalesCreateSchema)) dto: SalesCreateDto,
    @CurrentUser() operator: AuthUser,

  ) {
    return this.sale.create(dto, operator);
  }

  @Post('update')
  salesUpdate(
    @Body(new ZodValidationPipe(SalesUpdateSchema)) dto: SalesUpdateDto,
    @CurrentUser() operator: AuthUser,

  ) {
    return this.sale.update(dto, operator);
  }

  @Post('cancel')
  salesCancel(
    @Body(new ZodValidationPipe(SalesCancelSchema)) dto: SalesCancelDto,
    @CurrentUser() operator: AuthUser,

  ) {
    return this.sale.cancel(dto, operator);
  }

  @Post('invoice-update')
  salesInvoiceUpdate(
    @Body(new ZodValidationPipe(SalesInvoiceUpdateSchema)) dto: SalesInvoiceUpdateDto,
    @CurrentUser() operator: AuthUser,

  ) {
    return this.sale.invoiceUpdate(dto, operator);
  }

  @Post('return/list')
  saleReturnList(
    @Body(new ZodValidationPipe(SaleReturnListQuerySchema)) query: SaleReturnListQuery,
  ) {
    return this.saleReturnQuery.list(query);
  }

  @Post('return/detail')
  saleReturnDetail(@Body(new ZodValidationPipe(SalesDetailQuerySchema)) dto: SalesDetailQueryDto) {
    return this.saleReturnQuery.detail(toDbId(dto.id), undefined, dto.keyword);
  }

  @Post('return/create')
  saleReturnCreate(
    @Body(new ZodValidationPipe(SaleReturnCreateSchema)) dto: SaleReturnCreateDto,
    @CurrentUser() operator: AuthUser,

  ) {
    return this.saleReturn.create(dto, operator);
  }

  @Post('return/update')
  saleReturnUpdate(
    @Body(new ZodValidationPipe(SaleReturnUpdateSchema)) dto: SaleReturnUpdateDto,
    @CurrentUser() operator: AuthUser,

  ) {
    return this.saleReturn.update(dto, operator);
  }

  @Post('return/cancel')
  saleReturnCancel(
    @Body(new ZodValidationPipe(SaleReturnCancelSchema)) dto: SaleReturnCancelDto,
    @CurrentUser() operator: AuthUser,

  ) {
    return this.saleReturn.cancel(dto, operator);
  }

  @Post('return/operator-options')
  saleReturnOperatorOptions() {
    return this.saleReturnQuery.operatorOptions();
  }

}
