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
import { CustomerService } from './customer.service.js';

/**
 * 客户档案端点，契约见 api-contracts/customer.ts。
 * 查看 = customer.view；建档/编辑/删除 = customer.manage。
 * 无供应商端点；对账单端点归资金域（fund 模块）。
 */
@Controller('customer')
export class CustomerController {
  constructor(private readonly customer: CustomerService) {}

  @Post('list')
  @RequirePermissions('customer.view')
  customerList(
    @Body(new ZodValidationPipe(CustomerListQuerySchema)) query: CustomerListQuery,
  ): Promise<{ list: CustomerDto[]; total: number }> {
    return this.customer.customerList(query);
  }

  @Post('create')
  @RequirePermissions('customer.manage')
  customerCreate(
    @Body(new ZodValidationPipe(CustomerSaveSchema)) dto: CustomerSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerDto> {
    return this.customer.customerCreate(dto, operator, req.ip ?? '');
  }

  @Post('update')
  @RequirePermissions('customer.manage')
  customerUpdate(
    @Body(new ZodValidationPipe(CustomerSaveSchema.extend({ id: CustomerIdSchema.shape.id })))
    dto: CustomerSaveDto & { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerDto> {
    return this.customer.customerUpdate(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('delete')
  @RequirePermissions('customer.manage')
  customerDelete(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.customer.customerDelete(dto.id, operator, req.ip ?? '');
  }

  @Post('detail')
  @RequirePermissions('customer.view')
  customerDetail(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
  ): Promise<CustomerDto> {
    return this.customer.customerDetail(dto.id);
  }

  // 客户 360 视图（详情抽屉成交聚合）：纯读侧聚合，customer.view 即可

  @Post('stats')
  @RequirePermissions('customer.view')
  customerStats(@Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number }) {
    return this.customer.customerStats(dto.id);
  }

  // 客户随手建（开单场景）：建档动作，customer.manage（与品牌 ensure 同款）

  @Post('ensure')
  @RequirePermissions('customer.manage')
  customerEnsure(
    @Body(new ZodValidationPipe(CustomerEnsureSchema)) dto: CustomerEnsureDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerEnsureResult> {
    return this.customer.customerEnsure(dto, operator, req.ip ?? '');
  }

  @Post('batch-delete')
  @RequirePermissions('customer.manage')
  customerBatchDelete(
    @Body(new ZodValidationPipe(CustomerBatchIdsSchema)) dto: CustomerBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerBatchDeleteResult> {
    return this.customer.customerBatchDelete(dto, operator, req.ip ?? '');
  }

  @Post('batch-status')
  @RequirePermissions('customer.manage')
  customerBatchStatus(
    @Body(new ZodValidationPipe(CustomerBatchStatusSchema)) dto: CustomerBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ updated: number }> {
    return this.customer.customerBatchStatus(dto, operator, req.ip ?? '');
  }
}
