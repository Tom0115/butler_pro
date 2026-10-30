// 基础资料端点：品牌 + 单位 + 分类（2026-10-28 合并：原独立品牌控制器的 6 个品牌端点并回本文件，
// 基础资料四类档案统一由一个控制器承载，路径 /product/brand|unit|category/* 与权限码零变更）。
// 权限口径（5.7 矩阵）：查看类 product.view，管理类 product.manage。
import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  BrandIdSchema,
  BrandEnsureSchema,
  BrandBatchIdsSchema,
  BrandBatchStatusSchema,
  BrandListQuerySchema,
  BrandMergeSchema,
  BrandOptionsQuerySchema,
  BrandSaveSchema,
  BrandUpdateSchema,
  BrandUsageQuerySchema,
  type BrandBatchIdsDto,
  type BrandBatchStatusDto,
  type BrandDto,
  type BrandEnsureDto,
  type BrandEnsureResult,
  type BrandIdDto,
  type BrandListQuery,
  type BrandMergeDto,
  type BrandMergeResult,
  type BrandOptionsQuery,
  type BrandSaveDto,
  type BrandUpdateDto,
  type BrandUsageQuery,
  type BrandUsageResult,
  CategoryIdSchema,
  CategorySaveSchema,
  CategoryUpdateSchema,
  CategorySortSchema,
  CategoryTreeQuerySchema,
  UnitBatchIdsSchema,
  UnitBatchStatusSchema,
  UnitCreateSchema,
  UnitIdSchema,
  UnitListQuerySchema,
  UnitUpdateSchema,
  UnitUsageQuerySchema,
  type CategoryIdDto,
  type CategoryNode,
  type CategorySaveDto,
  type CategoryUpdateDto,
  type CategorySortDto,
  type CategoryTreeQuery,
  type UnitBatchDeleteResult,
  type UnitBatchIdsDto,
  type UnitBatchStatusDto,
  type UnitCreateDto,
  type UnitDto,
  type UnitIdDto,
  type UnitListQuery,
  type UnitUpdateDto,
  type UnitUsageQuery,
  type UnitUsageResult,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { MasterDataBrandService } from './master-data/master-data-brand.service.js';
import { MasterDataUnitService } from './master-data/master-data-unit.service.js';
import { MasterDataCategoryService } from './master-data/master-data-category.service.js';

@Controller('product')
export class MasterDataController {
  constructor(
    private readonly brand: MasterDataBrandService,
    private readonly unit: MasterDataUnitService,
    private readonly category: MasterDataCategoryService,
  ) {}

  // ---------------- 品牌 ----------------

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
    return this.brand.brandUpdate(dto, operator, req.ip ?? '');
  }

  @Post('brand/delete')
  @RequirePermissions('product.manage')
  brandDelete(
    @Body(new ZodValidationPipe(BrandIdSchema)) dto: BrandIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.brandDelete(dto, operator, req.ip ?? '');
  }

  @Post('brand/options')
  @RequirePermissions('product.view')
  brandOptions(@Body(new ZodValidationPipe(BrandOptionsQuerySchema)) query: BrandOptionsQuery) {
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

  // 品牌引用明细：查看类权限即可（仅读商品列表）
  @Post('brand/usage')
  @RequirePermissions('product.view')
  brandUsage(
    @Body(new ZodValidationPipe(BrandUsageQuerySchema)) query: BrandUsageQuery,
  ): Promise<BrandUsageResult> {
    return this.brand.brandUsage(query);
  }

  @Post('brand/batch-status')
  @RequirePermissions('product.manage')
  brandBatchStatus(
    @Body(new ZodValidationPipe(BrandBatchStatusSchema)) dto: BrandBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.brandBatchStatus(dto, operator, req.ip ?? '');
  }

  @Post('brand/batch-delete')
  @RequirePermissions('product.manage')
  brandBatchDelete(
    @Body(new ZodValidationPipe(BrandBatchIdsSchema)) dto: BrandBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.brandBatchDelete(dto, operator, req.ip ?? '');
  }

  @Post('brand/merge')
  @RequirePermissions('product.manage')
  brandMerge(
    @Body(new ZodValidationPipe(BrandMergeSchema)) dto: BrandMergeDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandMergeResult> {
    return this.brand.brandMerge(dto, operator, req.ip ?? '');
  }

  // ---------------- 单位 ----------------

  // 查看与管理的权限分离（5.7 矩阵：店员可查看 product.view，管理须 product.manage）
  @Post('unit/list')
  @RequirePermissions('product.view')
  unitList(
    @Body(new ZodValidationPipe(UnitListQuerySchema)) query: UnitListQuery,
  ) {
    return this.unit.unitList(query);
  }

  @Post('unit/create')
  @RequirePermissions('product.manage')
  unitCreate(
    @Body(new ZodValidationPipe(UnitCreateSchema)) dto: UnitCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitDto> {
    return this.unit.unitCreate(dto, operator, req.ip ?? '');
  }

  @Post('unit/update')
  @RequirePermissions('product.manage')
  unitUpdate(
    @Body(new ZodValidationPipe(UnitUpdateSchema)) dto: UnitUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitDto> {
    return this.unit.unitUpdate(dto, operator, req.ip ?? '');
  }

  @Post('unit/delete')
  @RequirePermissions('product.manage')
  unitDelete(
    @Body(new ZodValidationPipe(UnitIdSchema)) dto: UnitIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.unit.unitDelete(dto, operator, req.ip ?? '');
  }

  // 引用明细（列表点「商品数」进抽屉）：只读，走查看权限
  @Post('unit/usage')
  @RequirePermissions('product.view')
  unitUsage(
    @Body(new ZodValidationPipe(UnitUsageQuerySchema)) query: UnitUsageQuery,
  ): Promise<UnitUsageResult> {
    return this.unit.unitUsage(query);
  }

  // 批量启停 / 批量删除：改数据，走管理权限（与品牌 batch-* 同口径）
  @Post('unit/batch-status')
  @RequirePermissions('product.manage')
  unitBatchStatus(
    @Body(new ZodValidationPipe(UnitBatchStatusSchema)) dto: UnitBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ updated: number }> {
    return this.unit.unitBatchStatus(dto, operator, req.ip ?? '');
  }

  @Post('unit/batch-delete')
  @RequirePermissions('product.manage')
  unitBatchDelete(
    @Body(new ZodValidationPipe(UnitBatchIdsSchema)) dto: UnitBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitBatchDeleteResult> {
    return this.unit.unitBatchDelete(dto, operator, req.ip ?? '');
  }

  // ---------------- 分类 ----------------

  @Post('category/tree')
  @RequirePermissions('product.view')
  // body 恒为 {}（分类树无入参，2026-10-30 移除 keyword）；保留管道是为了与其余端点同构——
  // 非对象 body 仍会被拦成 VALIDATION_FAILED，将来加筛选参数也在此接住
  categoryTree(
    @Body(new ZodValidationPipe(CategoryTreeQuerySchema)) _query: CategoryTreeQuery,
  ): Promise<{ list: CategoryNode[] }> {
    return this.category.tree();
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
    return this.category.update(dto, operator, req.ip ?? '');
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
