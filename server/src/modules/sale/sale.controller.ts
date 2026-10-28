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
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { SaleService } from './order/sale.service.js';
import { SaleQueryService } from './order/sale-query.service.js';
import { SaleHoldService } from './order/sale-hold.service.js';
import { SaleReturnService } from './return/sale-return.service.js';
import { SaleReturnQueryService } from './return/sale-return-query.service.js';

/**
 * 销售端点（3.2）：
 * 查看与开单/退货 = sale.pos；作废（单据与无单退货）= sale.void（铁律 10）。
 * 挂单四径（2026-10-16）= sale.pos 共享池（老板挂、员工取）。
 */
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
  @RequirePermissions('sale.pos')
  salesList(@Body(new ZodValidationPipe(SalesListQuerySchema)) query: SalesListQuery) {
    return this.saleQuery.list(query);
  }

  // 开单人选项（业务员筛选）：数据来自单据本身，读侧随列表走 sale.pos
  @Post('creator-options')
  @RequirePermissions('sale.pos')
  salesCreatorOptions() {
    return this.saleQuery.creatorOptions();
  }

  // 最近成交价参考（开单单价格下拉，3.2）：读侧随开单走 sale.pos；消费的是售价非成本，无 cost 过滤

  @Post('last-price')
  @RequirePermissions('sale.pos')
  saleLastPrice(
    @Body(new ZodValidationPipe(SaleLastPriceQuerySchema)) query: SaleLastPriceQuery,
  ) {
    return this.saleQuery.lastPrice(query);
  }

  @Post('detail')
  @RequirePermissions('sale.pos')
  salesDetail(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleQuery.detail(dto.id);
  }

  // 幂等保护（2026-10-21 审计加固）：开单是"会产生库存流水与应收"的写操作，
  // 必须防手抖双击/网络重放/客户端重试导致的双单。客户端每次提交意图生成一个
  // X-Idempotency-Key，重试沿用同一个 → 重复请求回放首次响应。
  @Post('create')
  @Idempotent()
  @RequirePermissions('sale.pos')
  salesCreate(
    @Body(new ZodValidationPipe(SalesCreateSchema)) dto: SalesCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.sale.create(dto, operator, req.ip ?? '');
  }

  // ---------------- 挂单（2026-10-16）：未提交现场的共享暂存，购物车不是单据 ----------------

  @Post('hold/create')
  @RequirePermissions('sale.pos')
  holdCreate(
    @Body(new ZodValidationPipe(SaleHoldSaveSchema)) dto: SaleHoldSaveDto,
    @CurrentUser() operator: JwtUserPayload,
  ) {
    return this.hold.save(dto, operator);
  }

  @Post('hold/list')
  @RequirePermissions('sale.pos')
  holdList() {
    return this.hold.list();
  }

  @Post('hold/take')
  @RequirePermissions('sale.pos')
  holdTake(@Body(new ZodValidationPipe(SaleHoldIdSchema)) dto: SaleHoldIdDto) {
    return this.hold.take(dto.id);
  }

  @Post('hold/delete')
  @RequirePermissions('sale.pos')
  holdDelete(
    @Body(new ZodValidationPipe(SaleHoldIdSchema)) dto: SaleHoldIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.hold.remove(dto.id, operator, req.ip ?? '');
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

  // 开票补录 / 开票清单（C8）：随单据编辑走 sale.pos（店员可录，与编辑单据同权）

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
    return this.saleQuery.invoiceSheet(dto.id);
  }

  // 标记已打印（2026-10-07 送货单打印状态）：随打印动作，店员可打（与开单/编辑同权）
  @Post('mark-printed')
  @RequirePermissions('sale.pos')
  salesMarkPrinted(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.sale.markPrinted(dto.id);
  }

  // ---------------- 销售退货（2026-10-09 换货退役；2026-10-10 灵活模型 + 编辑对齐） ----------------

  @Post('return/list')
  @RequirePermissions('sale.pos')
  saleReturnList(
    @Body(new ZodValidationPipe(SaleReturnListQuerySchema)) query: SaleReturnListQuery,
  ) {
    return this.saleReturnQuery.list(query);
  }

  @Post('return/detail')
  @RequirePermissions('sale.pos')
  saleReturnDetail(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleReturnQuery.detail(dto.id);
  }

  @Post('return/create')
  @Idempotent()
  @RequirePermissions('sale.pos')
  saleReturnCreate(
    @Body(new ZodValidationPipe(SaleReturnCreateSchema)) dto: SaleReturnCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.saleReturn.create(dto, operator, req.ip ?? '');
  }

  // 编辑（2026-10-10 对齐销售单）：未作废随时可改冲正重出，店员可操作（与 create 同权）
  @Post('return/update')
  @RequirePermissions('sale.pos')
  saleReturnUpdate(
    @Body(new ZodValidationPipe(SaleReturnUpdateSchema)) dto: SaleReturnUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.saleReturn.update(dto, operator, req.ip ?? '');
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

  // 退货经办人选项（筛选用，2026-10-09）：数据来自单据本身，读侧随列表走 sale.pos
  @Post('return/operator-options')
  @RequirePermissions('sale.pos')
  saleReturnOperatorOptions() {
    return this.saleReturnQuery.operatorOptions();
  }

  // 标记凭证已打印（2026-10-09）：随打印动作，店员可打（与销售 mark-printed 同权）
  @Post('return/mark-printed')
  @RequirePermissions('sale.pos')
  saleReturnMarkPrinted(@Body(new ZodValidationPipe(SalesIdSchema)) dto: SalesIdDto) {
    return this.saleReturn.markPrinted(dto.id);
  }
}

