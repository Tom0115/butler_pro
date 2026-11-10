import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  CustomerListQuerySchema,
  CustomerSaveSchema,
  CustomerUpdateSchema,
  CustomerIdSchema,
  CustomerDeleteSchema,
  CustomerBatchIdsSchema,
  CustomerBatchStatusSchema,
  CustomerEnsureSchema,
  type CustomerBatchDeleteResult,
  type CustomerBatchIdsDto,
  type CustomerBatchStatusDto,
  type CustomerBatchStatusResult,
  type CustomerDeleteDto,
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
    @Body(new ZodValidationPipe(CustomerDeleteSchema)) dto: CustomerDeleteDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.customer.delete(dto, operator, req.ip ?? '');
  }

  @Post('detail')
  customerDetail(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
  ): Promise<CustomerDto> {
    return this.customer.detail(dto.id);
  }

  @Post('stats')
  customerStats(@Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number }) {
    return this.customer.stats(dto.id);
  }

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
  ): Promise<CustomerBatchStatusResult> {
    return this.customer.batchStatus(dto, operator, req.ip ?? '');
  }
}
