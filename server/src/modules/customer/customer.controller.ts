import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  CustomerListQuerySchema,
  CustomerSaveSchema,
  CustomerUpdateSchema,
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
  type CustomerUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { CustomerService } from './customer.service.js';

// 客户档案端点（契约见 api-contracts/customer.ts）：查看 = customer.view；建档/编辑/删除 = customer.manage；无供应商端点，对账单端点归资金域（fund 模块）。
@Controller('customer')
export class CustomerController {
  constructor(private readonly customer: CustomerService) {}

  @Post('list')
  customerList(
    @Body(new ZodValidationPipe(CustomerListQuerySchema)) query: CustomerListQuery,
  ): Promise<{ list: CustomerDto[]; total: number }> {
    return this.customer.list(query);
  }

  @Post('create')
  customerCreate(
    @Body(new ZodValidationPipe(CustomerSaveSchema)) dto: CustomerSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerDto> {
    return this.customer.create(dto, operator, req.ip ?? '');
  }

  @Post('update')
  customerUpdate(
    @Body(new ZodValidationPipe(CustomerUpdateSchema)) dto: CustomerUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerDto> {
    return this.customer.update(dto, operator, req.ip ?? '');
  }

  @Post('delete')
  customerDelete(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.customer.delete(dto.id, operator, req.ip ?? '');
  }

  @Post('detail')
  customerDetail(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
  ): Promise<CustomerDto> {
    return this.customer.detail(dto.id);
  }

  // 客户 360 视图（详情抽屉成交聚合）：纯读侧聚合，customer.view 即可

  @Post('stats')
  customerStats(@Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number }) {
    return this.customer.stats(dto.id);
  }

  // 客户随手建（开单场景）：建档动作，customer.manage（与品牌 ensure 同款）

  @Post('ensure')
  customerEnsure(
    @Body(new ZodValidationPipe(CustomerEnsureSchema)) dto: CustomerEnsureDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerEnsureResult> {
    return this.customer.ensure(dto, operator, req.ip ?? '');
  }

  @Post('batch-delete')
  customerBatchDelete(
    @Body(new ZodValidationPipe(CustomerBatchIdsSchema)) dto: CustomerBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerBatchDeleteResult> {
    return this.customer.batchDelete(dto, operator, req.ip ?? '');
  }

  @Post('batch-status')
  customerBatchStatus(
    @Body(new ZodValidationPipe(CustomerBatchStatusSchema)) dto: CustomerBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ updated: number }> {
    return this.customer.batchStatus(dto, operator, req.ip ?? '');
  }
}
