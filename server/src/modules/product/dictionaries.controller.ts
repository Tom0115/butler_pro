import { Body, Controller, Post } from '@nestjs/common';
import {
  BrandBatchIdsSchema,
  BrandBatchStatusSchema,
  BrandDeleteSchema,
  BrandIdSchema,
  BrandListQuerySchema,
  BrandSaveSchema,
  BrandUpdateSchema,
  CategoryDeleteSchema,
  CategorySaveSchema,
  CategoryUpdateSchema,
  UnitBatchIdsSchema,
  UnitBatchStatusSchema,
  UnitDeleteSchema,
  UnitIdSchema,
  UnitListQuerySchema,
  UnitSaveSchema,
  UnitUpdateSchema,
  type BatchDeleteResult,
  type BatchStatusResult,
  type BrandBatchIdsDto,
  type BrandBatchStatusDto,
  type BrandDeleteDto,
  type BrandDto,
  type BrandIdDto,
  type BrandListQuery,
  type BrandSaveDto,
  type BrandUpdateDto,
  type CategoryDeleteDto,
  type CategoryNodeDto,
  type CategorySaveDto,
  type CategoryUpdateDto,
  type UnitBatchIdsDto,
  type UnitBatchStatusDto,
  type UnitDeleteDto,
  type UnitDto,
  type UnitIdDto,
  type UnitListQuery,
  type UnitSaveDto,
  type UnitUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../../common/security/auth-context.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import { BrandService } from './dictionaries/brand.service.js';
import { BrandQueryService } from './dictionaries/brand-query.service.js';
import { CategoryService } from './dictionaries/category.service.js';
import { UnitService } from './dictionaries/unit.service.js';
import { UnitQueryService } from './dictionaries/unit-query.service.js';

@Controller('product')
export class DictionariesController {
  constructor(
    private readonly brand: BrandService,
    private readonly brandQuery: BrandQueryService,
    private readonly unit: UnitService,
    private readonly unitQuery: UnitQueryService,
    private readonly category: CategoryService,
  ) {}

  @Post('brand/list')
  brandList(@Body(new ZodValidationPipe(BrandListQuerySchema)) query: BrandListQuery) {
    return this.brandQuery.list(query);
  }

  @Post('brand/create')
  brandCreate(
    @Body(new ZodValidationPipe(BrandSaveSchema)) dto: BrandSaveDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<BrandDto> {
    return this.brand.create(dto, operator);
  }

  @Post('brand/update')
  brandUpdate(
    @Body(new ZodValidationPipe(BrandUpdateSchema)) dto: BrandUpdateDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<BrandDto> {
    return this.brand.update(dto, operator);
  }

  @Post('brand/delete')
  brandDelete(
    @Body(new ZodValidationPipe(BrandDeleteSchema)) dto: BrandDeleteDto,
    @CurrentUser() operator: AuthUser,
  ) {
    return this.brand.delete(dto, operator);
  }

  @Post('brand/options')
  brandOptions() {
    return this.brandQuery.options();
  }

  @Post('brand/detail')
  brandDetail(@Body(new ZodValidationPipe(BrandIdSchema)) dto: BrandIdDto): Promise<BrandDto> {
    return this.brandQuery.detail(dto);
  }

  @Post('brand/batch-status')
  brandBatchStatus(
    @Body(new ZodValidationPipe(BrandBatchStatusSchema)) dto: BrandBatchStatusDto,
    @CurrentUser() operator: AuthUser,
  ) {
    return this.brand.batchStatus(dto, operator);
  }

  @Post('brand/batch-delete')
  brandBatchDelete(
    @Body(new ZodValidationPipe(BrandBatchIdsSchema)) dto: BrandBatchIdsDto,
    @CurrentUser() operator: AuthUser,
  ) {
    return this.brand.batchDelete(dto, operator);
  }

  @Post('unit/list')
  unitList(
    @Body(new ZodValidationPipe(UnitListQuerySchema)) query: UnitListQuery,
  ) {
    return this.unitQuery.list(query);
  }

  @Post('unit/options')
  unitOptions() {
    return this.unitQuery.options();
  }

  @Post('unit/create')
  unitCreate(
    @Body(new ZodValidationPipe(UnitSaveSchema)) dto: UnitSaveDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<UnitDto> {
    return this.unit.create(dto, operator);
  }

  @Post('unit/update')
  unitUpdate(
    @Body(new ZodValidationPipe(UnitUpdateSchema)) dto: UnitUpdateDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<UnitDto> {
    return this.unit.update(dto, operator);
  }

  @Post('unit/detail')
  unitDetail(@Body(new ZodValidationPipe(UnitIdSchema)) dto: UnitIdDto): Promise<UnitDto> {
    return this.unitQuery.detail(dto);
  }

  @Post('unit/delete')
  unitDelete(
    @Body(new ZodValidationPipe(UnitDeleteSchema)) dto: UnitDeleteDto,
    @CurrentUser() operator: AuthUser,
  ) {
    return this.unit.delete(dto, operator);
  }

  @Post('unit/batch-status')
  unitBatchStatus(
    @Body(new ZodValidationPipe(UnitBatchStatusSchema)) dto: UnitBatchStatusDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<BatchStatusResult> {
    return this.unit.batchStatus(dto, operator);
  }

  @Post('unit/batch-delete')
  unitBatchDelete(
    @Body(new ZodValidationPipe(UnitBatchIdsSchema)) dto: UnitBatchIdsDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<BatchDeleteResult> {
    return this.unit.batchDelete(dto, operator);
  }

  @Post('category/tree')
  categoryTree(): Promise<{ list: CategoryNodeDto[] }> {
    return this.category.tree();
  }

  @Post('category/create')
  categoryCreate(
    @Body(new ZodValidationPipe(CategorySaveSchema)) dto: CategorySaveDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<CategoryNodeDto> {
    return this.category.create(dto, operator);
  }

  @Post('category/update')
  categoryUpdate(
    @Body(new ZodValidationPipe(CategoryUpdateSchema)) dto: CategoryUpdateDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<CategoryNodeDto> {
    return this.category.update(dto, operator);
  }

  @Post('category/delete')
  categoryDelete(
    @Body(new ZodValidationPipe(CategoryDeleteSchema)) dto: CategoryDeleteDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<{ success: true }> {
    return this.category.delete(dto, operator);
  }
}
