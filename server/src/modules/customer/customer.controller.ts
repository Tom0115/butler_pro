import { Body, Controller, Post } from '@nestjs/common';
import {
  CustomerBatchIdsSchema,
  CustomerBatchStatusSchema,
  CustomerDeleteSchema,
  CustomerEnsureSchema,
  CustomerIdSchema,
  CustomerListQuerySchema,
  CustomerSaveSchema,
  CustomerUpdateSchema,
  type BatchDeleteResult,
  type BatchStatusResult,
  type CustomerBatchIdsDto,
  type CustomerBatchStatusDto,
  type CustomerDeleteDto,
  type CustomerDto,
  type CustomerEnsureDto,
  type CustomerEnsureResult,
  type CustomerIdDto,
  type CustomerListQuery,
  type CustomerSaveDto,
  type CustomerUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../../common/security/auth-context.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import { CustomerService } from './customer.service.js';
import { CustomerQueryService } from './customer-query.service.js';
import { toDbId } from '../../common/utils/wire-id.js';

@Controller('customer')
export class CustomerController {
  constructor(
    private readonly customer: CustomerService,
    private readonly customerQuery: CustomerQueryService,
  ) {}

  @Post('list')
  customerList(
    @Body(new ZodValidationPipe(CustomerListQuerySchema)) query: CustomerListQuery,
  ): Promise<{ list: CustomerDto[]; total: number }> {
    return this.customerQuery.list(query);
  }

  @Post('options')
  customerOptions() {
    return this.customerQuery.options();
  }

  @Post('create')
  customerCreate(
    @Body(new ZodValidationPipe(CustomerSaveSchema)) dto: CustomerSaveDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<CustomerDto> {
    return this.customer.create(dto, operator);
  }

  @Post('update')
  customerUpdate(
    @Body(new ZodValidationPipe(CustomerUpdateSchema)) dto: CustomerUpdateDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<CustomerDto> {
    return this.customer.update(dto, operator);
  }

  @Post('delete')
  customerDelete(
    @Body(new ZodValidationPipe(CustomerDeleteSchema)) dto: CustomerDeleteDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<{ success: true }> {
    return this.customer.delete(dto, operator);
  }

  @Post('detail')
  customerDetail(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: CustomerIdDto,
  ): Promise<CustomerDto> {
    return this.customerQuery.detail(toDbId(dto.id));
  }

  @Post('ensure')
  customerEnsure(
    @Body(new ZodValidationPipe(CustomerEnsureSchema)) dto: CustomerEnsureDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<CustomerEnsureResult> {
    return this.customer.ensure(dto, operator);
  }

  @Post('batch-delete')
  customerBatchDelete(
    @Body(new ZodValidationPipe(CustomerBatchIdsSchema)) dto: CustomerBatchIdsDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<BatchDeleteResult> {
    return this.customer.batchDelete(dto, operator);
  }

  @Post('batch-status')
  customerBatchStatus(
    @Body(new ZodValidationPipe(CustomerBatchStatusSchema)) dto: CustomerBatchStatusDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<BatchStatusResult> {
    return this.customer.batchStatus(dto, operator);
  }
}
