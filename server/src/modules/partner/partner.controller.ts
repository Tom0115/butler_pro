import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  SupplierListQuerySchema,
  SupplierSaveSchema,
  SupplierIdSchema,
  CustomerListQuerySchema,
  CustomerSaveSchema,
  CustomerIdSchema,
  CustomerBatchIdsSchema,
  CustomerEnsureSchema,
  CustomerStatementQuerySchema,
  type CustomerBatchDeleteResult,
  type CustomerBatchIdsDto,
  type CustomerDto,
  type CustomerEnsureDto,
  type CustomerEnsureResult,
  type CustomerListQuery,
  type CustomerListRowDto,
  type CustomerSaveDto,
  type CustomerStatementQuery,
  type SupplierDto,
  type SupplierListQuery,
  type SupplierSaveDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PartnerService } from './partner.service.js';

/**
 * 往来单位（供应商/客户）端点，契约见 api-contracts/partner.ts。
 * 查看 = partner.view；建档/编辑/删除 = partner.manage（2026-09-23 自 product.* 迁移）。
 */
@Controller('partner')
export class PartnerController {
  constructor(private readonly partner: PartnerService) {}

  // ---------------- 供应商 ----------------

  @Post('supplier/list')
  @RequirePermissions('partner.view')
  supplierList(
    @Body(new ZodValidationPipe(SupplierListQuerySchema)) query: SupplierListQuery,
  ): Promise<{ list: SupplierDto[]; total: number }> {
    return this.partner.supplierList(query);
  }

  @Post('supplier/create')
  @RequirePermissions('partner.manage')
  supplierCreate(
    @Body(new ZodValidationPipe(SupplierSaveSchema)) dto: SupplierSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<SupplierDto> {
    return this.partner.supplierCreate(dto, operator, req.ip ?? '');
  }

  @Post('supplier/update')
  @RequirePermissions('partner.manage')
  supplierUpdate(
    @Body(new ZodValidationPipe(SupplierSaveSchema.extend({ id: SupplierIdSchema.shape.id })))
    dto: SupplierSaveDto & { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<SupplierDto> {
    return this.partner.supplierUpdate(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('supplier/delete')
  @RequirePermissions('partner.manage')
  supplierDelete(
    @Body(new ZodValidationPipe(SupplierIdSchema)) dto: { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.partner.supplierDelete(dto.id, operator, req.ip ?? '');
  }

  @Post('supplier/detail')
  @RequirePermissions('partner.view')
  supplierDetail(
    @Body(new ZodValidationPipe(SupplierIdSchema)) dto: { id: number },
  ): Promise<SupplierDto> {
    return this.partner.supplierDetail(dto.id);
  }

  // ---------------- 客户 ----------------

  @Post('customer/list')
  @RequirePermissions('partner.view')
  customerList(
    @Body(new ZodValidationPipe(CustomerListQuerySchema)) query: CustomerListQuery,
  ): Promise<{ list: CustomerListRowDto[]; total: number }> {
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

  // 客户 360 视图（详情抽屉交易聚合）：纯读侧聚合，partner.view 即可

  @Post('customer/stats')
  @RequirePermissions('partner.view')
  customerStats(@Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number }) {
    return this.partner.customerStats(dto.id);
  }

  // 客户对账单（打印/对账）：读侧，partner.view

  @Post('customer/statement')
  @RequirePermissions('partner.view')
  customerStatement(
    @Body(new ZodValidationPipe(CustomerStatementQuerySchema)) query: CustomerStatementQuery,
  ) {
    return this.partner.customerStatement(query);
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
}
