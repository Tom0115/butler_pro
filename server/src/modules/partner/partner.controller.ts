import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  CustomerListQuerySchema,
  CustomerSaveSchema,
  CustomerIdSchema,
  CustomerBatchIdsSchema,
  CustomerBatchStatusSchema,
  CustomerEnsureSchema,
  type CustomerBatchDeleteResult,
  type CustomerBatchIdsDto,
  type CustomerBatchStatusDto,
  type CustomerDto,
  type CustomerEnsureDto,
  type CustomerEnsureResult,
  type CustomerListQuery,
  type CustomerSaveDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PartnerService } from './partner.service.js';

/**
 * 客户档案端点，契约见 api-contracts/partner.ts。
 * 查看 = partner.view；建档/编辑/删除 = partner.manage（2026-09-23 自 product.* 迁移）。
 * 2026-10-04 精简：供应商端点与对账单端点随域退役。
 */
@Controller('partner')
export class PartnerController {
  constructor(private readonly partner: PartnerService) {}

  @Post('customer/list')
  @RequirePermissions('partner.view')
  customerList(
    @Body(new ZodValidationPipe(CustomerListQuerySchema)) query: CustomerListQuery,
  ): Promise<{ list: CustomerDto[]; total: number }> {
    return this.partner.customerList(query);
  }

  @Post('customer/create')
  @RequirePermissions('partner.manage')
  customerCreate(
    @Body(new ZodValidationPipe(CustomerSaveSchema)) dto: CustomerSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerDto> {
    return this.partner.customerCreate(dto, operator, req.ip ?? '');
  }

  @Post('customer/update')
  @RequirePermissions('partner.manage')
  customerUpdate(
    @Body(new ZodValidationPipe(CustomerSaveSchema.extend({ id: CustomerIdSchema.shape.id })))
    dto: CustomerSaveDto & { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerDto> {
    return this.partner.customerUpdate(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('customer/delete')
  @RequirePermissions('partner.manage')
  customerDelete(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.partner.customerDelete(dto.id, operator, req.ip ?? '');
  }

  @Post('customer/detail')
  @RequirePermissions('partner.view')
  customerDetail(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
  ): Promise<CustomerDto> {
    return this.partner.customerDetail(dto.id);
  }

  // 客户 360 视图（详情抽屉成交聚合）：纯读侧聚合，partner.view 即可

  @Post('customer/stats')
  @RequirePermissions('partner.view')
  customerStats(@Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number }) {
    return this.partner.customerStats(dto.id);
  }

  // 客户随手建（开单场景）：建档动作，partner.manage（与品牌 ensure 同款）

  @Post('customer/ensure')
  @RequirePermissions('partner.manage')
  customerEnsure(
    @Body(new ZodValidationPipe(CustomerEnsureSchema)) dto: CustomerEnsureDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerEnsureResult> {
    return this.partner.customerEnsure(dto, operator, req.ip ?? '');
  }

  @Post('customer/batch-delete')
  @RequirePermissions('partner.manage')
  customerBatchDelete(
    @Body(new ZodValidationPipe(CustomerBatchIdsSchema)) dto: CustomerBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerBatchDeleteResult> {
    return this.partner.customerBatchDelete(dto, operator, req.ip ?? '');
  }

  @Post('customer/batch-status')
  @RequirePermissions('partner.manage')
  customerBatchStatus(
    @Body(new ZodValidationPipe(CustomerBatchStatusSchema)) dto: CustomerBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ updated: number }> {
    return this.partner.customerBatchStatus(dto, operator, req.ip ?? '');
  }
}
