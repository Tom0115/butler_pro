import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  SaleReturnCancelSchema,
  SaleReturnCreateSchema,
  SaleReturnListQuerySchema,
  SalesCancelSchema,
  SalesCreateSchema,
  SalesExecuteSchema,
  SalesIdSchema,
  SalesInvoiceUpdateSchema,
  SalesItemSummaryQuerySchema,
  SalesListQuerySchema,
  SalesUpdateSchema,
  SaleLastPriceQuerySchema,
  type SaleLastPriceQuery,
  type SaleReturnCancelDto,
  type SaleReturnCreateDto,
  type SaleReturnListQuery,
  type SalesCancelDto,
  type SalesCreateDto,
  type SalesExecuteDto,
  type SalesIdDto,
  type SalesInvoiceUpdateDto,
  type SalesItemSummaryQuery,
  type SalesListQuery,
  type SalesUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser, hasPermission } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { SaleService } from './sale.service.js';
import { SaleReturnService } from './sale-return.service.js';

/**
 * 销售端点（3.3）：
 * 查看与开单/执行出库/退换货 = sale.pos；作废（单据与无单退换货）= sale.void（铁律 10）。
 * 成本快照字段按 product.cost 角色过滤输出（服务层）。
 */
@Controller('sale')
export class SaleController {
  constructor(
    private readonly sale: SaleService,
    private readonly saleReturn: SaleReturnService,
  ) {}

  @Post('list')
  @RequirePermissions('sale.pos')
  salesList(@Body(new ZodValidationPipe(SalesListQuerySchema)) query: SalesListQuery) {
    return this.sale.list(query);
  }

  @Post('item-summary')
  @RequirePermissions('sale.pos')
  salesItemSummary(
    @Body(new ZodValidationPipe(SalesItemSummaryQuerySchema)) query: SalesItemSummaryQuery,
  ) {
    return this.sale.itemSummary(query);
  }

  // 最近成交价参考（开单单价格下拉，3.3）：读侧随开单走 sale.pos；消费的是售价非成本，无 cost 过滤

  @Post('last-price')
  @RequirePermissions('sale.pos')
  saleLastPrice(
    @Body(new ZodValidationPipe(SaleLastPriceQuerySchema)) query: SaleLastPriceQuery,
  ) {
    return this.sale.lastPrice(query);
  }

  @Post('detail')
  @RequirePermissions('sale.pos')
  salesDetail(
    @Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto,
    @CurrentUser() operator: JwtUserPayload,
  ) {
    return this.sale.detail(dto.id, hasPermission(operator, 'product.cost'));
  }

  @Post('create')
  @RequirePermissions('sale.pos')
  salesCreate(
    @Body(new ZodValidationPipe(SalesCreateSchema)) dto: SalesCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.create(dto, operator, req.ip ?? '');
  }

  @Post('execute')
  @RequirePermissions('sale.pos')
  salesExecute(
    @Body(new ZodValidationPipe(SalesExecuteSchema)) dto: SalesExecuteDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.execute(dto, operator, req.ip ?? '');
  }

  @Post('update')
  @RequirePermissions('sale.pos')
  salesUpdate(
    @Body(new ZodValidationPipe(SalesUpdateSchema)) dto: SalesUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.update(dto, operator, req.ip ?? '');
  }

  @Post('cancel')
  @RequirePermissions('sale.void')
  salesCancel(
    @Body(new ZodValidationPipe(SalesCancelSchema)) dto: SalesCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.cancel(dto, operator, req.ip ?? '');
  }

  // 开票补录 / 开票清单（D11）：随单据编辑走 sale.pos（店员可录，与编辑单据同权）

  @Post('invoice-update')
  @RequirePermissions('sale.pos')
  salesInvoiceUpdate(
    @Body(new ZodValidationPipe(SalesInvoiceUpdateSchema)) dto: SalesInvoiceUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.invoiceUpdate(dto, operator, req.ip ?? '');
  }

  @Post('invoice-sheet')
  @RequirePermissions('sale.pos')
  salesInvoiceSheet(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.sale.invoiceSheet(dto.id);
  }

  // ---------------- 销售退换货 ----------------

  @Post('return/list')
  @RequirePermissions('sale.pos')
  saleReturnList(
    @Body(new ZodValidationPipe(SaleReturnListQuerySchema)) query: SaleReturnListQuery,
  ) {
    return this.saleReturn.list(query);
  }

  @Post('return/detail')
  @RequirePermissions('sale.pos')
  saleReturnDetail(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleReturn.detail(dto.id);
  }

  @Post('return/create')
  @RequirePermissions('sale.pos')
  saleReturnCreate(
    @Body(new ZodValidationPipe(SaleReturnCreateSchema)) dto: SaleReturnCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.saleReturn.create(dto, operator, req.ip ?? '');
  }

  @Post('return/cancel')
  @RequirePermissions('sale.void')
  saleReturnCancel(
    @Body(new ZodValidationPipe(SaleReturnCancelSchema)) dto: SaleReturnCancelDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.saleReturn.cancel(dto, operator, req.ip ?? '');
  }
}
