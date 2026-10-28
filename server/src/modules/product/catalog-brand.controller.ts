// 品牌档案端点（2026-10-26，Q3 收口）：此前六个品牌端点分散在两个控制器——
// list/create/update/delete 在 CatalogController，options/ensure 在 ProductController，
// 两个控制器都挂在 @Controller('product') 下，读品牌接口必须横跳两个文件。
// 路径、权限码、请求/响应契约一个字未改，只是把归属收敛到一个文件。
//
// 权限口径（5.7 矩阵）：查看类 product.view，写类 product.manage。
import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  BrandIdSchema,
  BrandEnsureSchema,
  BrandListQuerySchema,
  BrandSaveSchema,
  BrandUpdateSchema,
  type BrandDto,
  type BrandEnsureDto,
  type BrandEnsureResult,
  type BrandIdDto,
  type BrandListQuery,
  type BrandSaveDto,
  type BrandUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser, RequirePermissions } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { CatalogBrandService } from './catalog/catalog-brand.service.js';

@Controller('product')
export class CatalogBrandController {
  constructor(private readonly brand: CatalogBrandService) {}

  @Post('brand/list')
  @RequirePermissions('product.view')
  brandList(@Body(new ZodValidationPipe(BrandListQuerySchema)) query: BrandListQuery) {
    return this.brand.brandList(query);
  }

  @Post('brand/create')
  @RequirePermissions('product.manage')
  brandCreate(
    @Body(new ZodValidationPipe(BrandSaveSchema)) dto: BrandSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandDto> {
    return this.brand.brandCreate(dto, operator, req.ip ?? '');
  }

  @Post('brand/update')
  @RequirePermissions('product.manage')
  brandUpdate(
    @Body(new ZodValidationPipe(BrandUpdateSchema)) dto: BrandUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandDto> {
    return this.brand.brandUpdate(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('brand/delete')
  @RequirePermissions('product.manage')
  brandDelete(
    @Body(new ZodValidationPipe(BrandIdSchema)) dto: BrandIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.brandDelete(dto.id, operator, req.ip ?? '');
  }

  @Post('brand/options')
  @RequirePermissions('product.view')
  brandOptions(@Body(new ZodValidationPipe(BrandListQuerySchema)) query: BrandListQuery) {
    return this.brand.brandOptions(query.keyword);
  }

  @Post('brand/ensure')
  @RequirePermissions('product.manage')
  brandEnsure(
    @Body(new ZodValidationPipe(BrandEnsureSchema)) dto: BrandEnsureDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandEnsureResult> {
    return this.brand.brandEnsure(dto, operator, req.ip ?? '');
  }
}
