import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  ProductImportSchema,
  SupplierListQuerySchema,
  SupplierSaveSchema,
  SupplierIdSchema,
  CustomerListQuerySchema,
  CustomerSaveSchema,
  CustomerIdSchema,
  CustomerBatchIdsSchema,
  type CustomerBatchDeleteResult,
  type CustomerBatchIdsDto,
  type CustomerDto,
  type CustomerListQuery,
  type CustomerListRowDto,
  type CustomerSaveDto,
  type ProductImportDto,
  type ProductImportResult,
  type SupplierDto,
  type SupplierListQuery,
  type SupplierSaveDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PartnerService } from './partner.service.js';
import { ProductService } from './product.service.js';
import { ProductImportService } from './product-import.service.js';

/** 供应商/客户（基础资料·往来单位）+ 商品 Excel 导入端点 */
@Controller('product')
export class PartnerController {
  constructor(
    private readonly partner: PartnerService,
    private readonly product: ProductService,
    private readonly productImport: ProductImportService,
  ) {}

  // ---------------- 供应商 ----------------

  @Post('supplier/list')
  @RequirePermissions('product.view')
  supplierList(
    @Body(new ZodValidationPipe(SupplierListQuerySchema)) query: SupplierListQuery,
  ): Promise<{ list: SupplierDto[]; total: number }> {
    return this.partner.supplierList(query);
  }

  @Post('supplier/create')
  @RequirePermissions('product.manage')
  supplierCreate(
    @Body(new ZodValidationPipe(SupplierSaveSchema)) dto: SupplierSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<SupplierDto> {
    return this.partner.supplierCreate(dto, operator, req.ip ?? '');
  }

  @Post('supplier/update')
  @RequirePermissions('product.manage')
  supplierUpdate(
    @Body(new ZodValidationPipe(SupplierSaveSchema.extend({ id: SupplierIdSchema.shape.id })))
    dto: SupplierSaveDto & { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<SupplierDto> {
    return this.partner.supplierUpdate(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('supplier/delete')
  @RequirePermissions('product.manage')
  supplierDelete(
    @Body(new ZodValidationPipe(SupplierIdSchema)) dto: { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.partner.supplierDelete(dto.id, operator, req.ip ?? '');
  }

  @Post('supplier/detail')
  @RequirePermissions('product.view')
  supplierDetail(
    @Body(new ZodValidationPipe(SupplierIdSchema)) dto: { id: number },
  ): Promise<SupplierDto> {
    return this.partner.supplierDetail(dto.id);
  }

  // ---------------- 客户 ----------------

  @Post('customer/list')
  @RequirePermissions('product.view')
  customerList(
    @Body(new ZodValidationPipe(CustomerListQuerySchema)) query: CustomerListQuery,
  ): Promise<{ list: CustomerListRowDto[]; total: number }> {
    return this.partner.customerList(query);
  }

  @Post('customer/create')
  @RequirePermissions('product.manage')
  customerCreate(
    @Body(new ZodValidationPipe(CustomerSaveSchema)) dto: CustomerSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerDto> {
    return this.partner.customerCreate(dto, operator, req.ip ?? '');
  }

  @Post('customer/update')
  @RequirePermissions('product.manage')
  customerUpdate(
    @Body(new ZodValidationPipe(CustomerSaveSchema.extend({ id: CustomerIdSchema.shape.id })))
    dto: CustomerSaveDto & { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerDto> {
    return this.partner.customerUpdate(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('customer/delete')
  @RequirePermissions('product.manage')
  customerDelete(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.partner.customerDelete(dto.id, operator, req.ip ?? '');
  }

  @Post('customer/detail')
  @RequirePermissions('product.view')
  customerDetail(
    @Body(new ZodValidationPipe(CustomerIdSchema)) dto: { id: number },
  ): Promise<CustomerDto> {
    return this.partner.customerDetail(dto.id);
  }

  @Post('customer/batch-delete')
  @RequirePermissions('product.manage')
  customerBatchDelete(
    @Body(new ZodValidationPipe(CustomerBatchIdsSchema)) dto: CustomerBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CustomerBatchDeleteResult> {
    return this.partner.customerBatchDelete(dto, operator, req.ip ?? '');
  }

  // ---------------- 商品 Excel 导入 ----------------

  @Post('import')
  @RequirePermissions('product.manage')
  import(
    @Body(new ZodValidationPipe(ProductImportSchema)) dto: ProductImportDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductImportResult> {
    return this.productImport.import(dto.rows, operator, req.ip ?? '');
  }
}
