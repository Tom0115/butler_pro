import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  BrandIdSchema,
  BrandSaveSchema,
  BrandListQuerySchema,
  UnitIdSchema,
  UnitSaveSchema,
  UnitListQuerySchema,
  type BrandIdDto,
  type BrandListQuery,
  type BrandSaveDto,
  type BrandDto,
  type UnitIdDto,
  type UnitListQuery,
  type UnitSaveDto,
  type UnitDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { CatalogService } from './catalog.service.js';

@Controller('product')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  // 查看与管理的权限分离（5.7 矩阵：店员可查看 product.view，管理须 product.manage）
  @Post('brand/list')
  @RequirePermissions('product.view')
  brandList(
    @Body(new ZodValidationPipe(BrandListQuerySchema)) query: BrandListQuery,
  ) {
    return this.catalog.brandList(query);
  }

  @Post('brand/create')
  @RequirePermissions('product.manage')
  brandCreate(
    @Body(new ZodValidationPipe(BrandSaveSchema)) dto: BrandSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandDto> {
    return this.catalog.brandCreate(dto, operator, req.ip ?? '');
  }

  @Post('brand/update')
  @RequirePermissions('product.manage')
  brandUpdate(
    @Body(new ZodValidationPipe(BrandSaveSchema.extend({ id: BrandIdSchema.shape.id })))
    dto: BrandSaveDto & BrandIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandDto> {
    return this.catalog.brandUpdate(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('brand/delete')
  @RequirePermissions('product.manage')
  brandDelete(
    @Body(new ZodValidationPipe(BrandIdSchema)) dto: BrandIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.catalog.brandDelete(dto.id, operator, req.ip ?? '');
  }

  @Post('unit/list')
  @RequirePermissions('product.view')
  unitList(
    @Body(new ZodValidationPipe(UnitListQuerySchema)) query: UnitListQuery,
  ) {
    return this.catalog.unitList(query);
  }

  @Post('unit/create')
  @RequirePermissions('product.manage')
  unitCreate(
    @Body(new ZodValidationPipe(UnitSaveSchema)) dto: UnitSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitDto> {
    return this.catalog.unitCreate(dto, operator, req.ip ?? '');
  }

  @Post('unit/update')
  @RequirePermissions('product.manage')
  unitUpdate(
    @Body(new ZodValidationPipe(UnitSaveSchema.extend({ id: UnitIdSchema.shape.id })))
    dto: UnitSaveDto & UnitIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitDto> {
    return this.catalog.unitUpdate(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('unit/delete')
  @RequirePermissions('product.manage')
  unitDelete(
    @Body(new ZodValidationPipe(UnitIdSchema)) dto: UnitIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.catalog.unitDelete(dto.id, operator, req.ip ?? '');
  }
}
