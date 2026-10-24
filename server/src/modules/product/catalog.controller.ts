import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  BrandIdSchema,
  BrandSaveSchema,
  BrandUpdateSchema,
  BrandListQuerySchema,
  CategoryIdSchema,
  CategorySaveSchema,
  CategoryUpdateSchema,
  CategorySortSchema,
  CategoryTreeQuerySchema,
  UnitIdSchema,
  UnitSaveSchema,
  UnitUpdateSchema,
  UnitListQuerySchema,
  type BrandIdDto,
  type BrandListQuery,
  type BrandSaveDto,
  type BrandUpdateDto,
  type BrandDto,
  type CategoryIdDto,
  type CategoryNode,
  type CategorySaveDto,
  type CategoryUpdateDto,
  type CategorySortDto,
  type CategoryTreeQuery,
  type UnitIdDto,
  type UnitListQuery,
  type UnitSaveDto,
  type UnitUpdateDto,
  type UnitDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { CatalogService } from './catalog.service.js';
import { CatalogBrandService } from './catalog-brand.service.js';
import { CategoryService } from './category.service.js';

@Controller('product')
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly brand: CatalogBrandService,
    private readonly category: CategoryService,
  ) {}

  // 查看与管理的权限分离（5.7 矩阵：店员可查看 product.view，管理须 product.manage）
  @Post('brand/list')
  @RequirePermissions('product.view')
  brandList(
    @Body(new ZodValidationPipe(BrandListQuerySchema)) query: BrandListQuery,
  ) {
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
    @Body(new ZodValidationPipe(UnitUpdateSchema)) dto: UnitUpdateDto,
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

  // ---------------- 分类 ----------------

  @Post('category/tree')
  @RequirePermissions('product.view')
  categoryTree(
    @Body(new ZodValidationPipe(CategoryTreeQuerySchema)) query: CategoryTreeQuery,
  ) {
    return this.category.tree(query);
  }

  @Post('category/create')
  @RequirePermissions('product.manage')
  categoryCreate(
    @Body(new ZodValidationPipe(CategorySaveSchema)) dto: CategorySaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CategoryNode> {
    return this.category.create(dto, operator, req.ip ?? '');
  }

  @Post('category/update')
  @RequirePermissions('product.manage')
  categoryUpdate(
    @Body(new ZodValidationPipe(CategoryUpdateSchema)) dto: CategoryUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CategoryNode> {
    return this.category.update(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('category/sort')
  @RequirePermissions('product.manage')
  categorySort(
    @Body(new ZodValidationPipe(CategorySortSchema)) dto: CategorySortDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.category.sort(dto, operator, req.ip ?? '');
  }

  @Post('category/delete')
  @RequirePermissions('product.manage')
  categoryDelete(
    @Body(new ZodValidationPipe(CategoryIdSchema)) dto: CategoryIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.category.delete(dto.id, operator, req.ip ?? '');
  }
}
