import { Body, Controller, Post } from '@nestjs/common';
import {
  CustomerListQuerySchema,
  CustomerOptionsQuerySchema,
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
  type CustomerOption,
  type CustomerOptionsQuery,
  type CustomerSaveDto,
  type CustomerUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.decorators.js';
import { CustomerService } from './customer.service.js';
import { toDbId } from '../../common/utils/wire-id.js';

@Controller('customer')
export class CustomerController {
  constructor(private readonly customer: CustomerService) {}

  @Post('list')
  customerList(
    @Body(new ZodValidationPipe(CustomerListQuerySchema)) query: CustomerListQuery,
  ): Promise<{ list: CustomerDto[]; total: number }> {
    return this.customer.list(query);
  }

  @Post('options')
  customerOptions(
    @Body(new ZodValidationPipe(CustomerOptionsQuerySchema)) query: CustomerOptionsQuery,
  ): Promise<{ list: CustomerOption[] }> {
    return this.customer.options(query);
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
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: string },
  ): Promise<CustomerDto> {
    return this.customer.detail(toDbId(dto.id));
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

  ): Promise<CustomerBatchDeleteResult> {
    return this.customer.batchDelete(dto, operator);
  }

  @Post('batch-status')
  customerBatchStatus(
    @Body(new ZodValidationPipe(CustomerBatchStatusSchema)) dto: CustomerBatchStatusDto,
    @CurrentUser() operator: AuthUser,

  ): Promise<CustomerBatchStatusResult> {
    return this.customer.batchStatus(dto, operator);
  }
}
