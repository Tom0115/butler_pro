// 基础资料端点：品牌 + 单位 + 分类，路径 /product/brand|unit|category/*（2026-11-02 起无权限码，登录即可查看与管理）。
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
import { CurrentUser } from '../auth/auth.decorators.js';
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
  brandList(@Body(new ZodValidationPipe(BrandListQuerySchema)) query: BrandListQuery) {
    return this.brand.list(query);
  }

  @Post('brand/create')
  brandCreate(
    @Body(new ZodValidationPipe(BrandSaveSchema)) dto: BrandSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandDto> {
    return this.brand.create(dto, operator, req.ip ?? '');
  }

  @Post('brand/update')
  brandUpdate(
    @Body(new ZodValidationPipe(BrandUpdateSchema)) dto: BrandUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandDto> {
    return this.brand.update(dto, operator, req.ip ?? '');
  }

  @Post('brand/delete')
  brandDelete(
    @Body(new ZodValidationPipe(BrandIdSchema)) dto: BrandIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.delete(dto, operator, req.ip ?? '');
  }

  @Post('brand/options')
  brandOptions(@Body(new ZodValidationPipe(BrandOptionsQuerySchema)) query: BrandOptionsQuery) {
    return this.brand.options(query.keyword);
  }

  @Post('brand/ensure')
  brandEnsure(
    @Body(new ZodValidationPipe(BrandEnsureSchema)) dto: BrandEnsureDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandEnsureResult> {
    return this.brand.ensure(dto, operator, req.ip ?? '');
  }

  // 品牌引用明细：查看类权限即可（仅读商品列表）
  @Post('brand/usage')
  brandUsage(
    @Body(new ZodValidationPipe(BrandUsageQuerySchema)) query: BrandUsageQuery,
  ): Promise<BrandUsageResult> {
    return this.brand.usage(query);
  }

  @Post('brand/batch-status')
  brandBatchStatus(
    @Body(new ZodValidationPipe(BrandBatchStatusSchema)) dto: BrandBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.batchStatus(dto, operator, req.ip ?? '');
  }

  @Post('brand/batch-delete')
  brandBatchDelete(
    @Body(new ZodValidationPipe(BrandBatchIdsSchema)) dto: BrandBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.batchDelete(dto, operator, req.ip ?? '');
  }

  @Post('brand/merge')
  brandMerge(
    @Body(new ZodValidationPipe(BrandMergeSchema)) dto: BrandMergeDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandMergeResult> {
    return this.brand.merge(dto, operator, req.ip ?? '');
  }

  // ---------------- 单位 ----------------

  // 单位选项与管理（5.7：2026-11-02 起查看与管理不再分离，登录即可）
  @Post('unit/list')
  unitList(
    @Body(new ZodValidationPipe(UnitListQuerySchema)) query: UnitListQuery,
  ) {
    return this.unit.list(query);
  }

  @Post('unit/create')
  unitCreate(
    @Body(new ZodValidationPipe(UnitCreateSchema)) dto: UnitCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitDto> {
    return this.unit.create(dto, operator, req.ip ?? '');
  }

  @Post('unit/update')
  unitUpdate(
    @Body(new ZodValidationPipe(UnitUpdateSchema)) dto: UnitUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitDto> {
    return this.unit.update(dto, operator, req.ip ?? '');
  }

  @Post('unit/delete')
  unitDelete(
    @Body(new ZodValidationPipe(UnitIdSchema)) dto: UnitIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.unit.delete(dto, operator, req.ip ?? '');
  }

  // 引用明细（列表点「商品数」进抽屉）：只读，走查看权限
  @Post('unit/usage')
  unitUsage(
    @Body(new ZodValidationPipe(UnitUsageQuerySchema)) query: UnitUsageQuery,
  ): Promise<UnitUsageResult> {
    return this.unit.usage(query);
  }

  // 批量启停 / 批量删除：改数据，走管理权限（与品牌 batch-* 同口径）
  @Post('unit/batch-status')
  unitBatchStatus(
    @Body(new ZodValidationPipe(UnitBatchStatusSchema)) dto: UnitBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ updated: number }> {
    return this.unit.batchStatus(dto, operator, req.ip ?? '');
  }

  @Post('unit/batch-delete')
  unitBatchDelete(
    @Body(new ZodValidationPipe(UnitBatchIdsSchema)) dto: UnitBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitBatchDeleteResult> {
    return this.unit.batchDelete(dto, operator, req.ip ?? '');
  }

  // ---------------- 分类 ----------------

  @Post('category/tree')
  // body 恒为 {}（分类树无入参；按名过滤会裁掉中间层让整枝消失）；保留管道只为与其余端点同构——非对象 body 仍拦成 VALIDATION_FAILED
  categoryTree(
    @Body(new ZodValidationPipe(CategoryTreeQuerySchema)) _query: CategoryTreeQuery,
  ): Promise<{ list: CategoryNode[] }> {
    return this.category.tree();
  }

  @Post('category/create')
  categoryCreate(
    @Body(new ZodValidationPipe(CategorySaveSchema)) dto: CategorySaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CategoryNode> {
    return this.category.create(dto, operator, req.ip ?? '');
  }

  @Post('category/update')
  categoryUpdate(
    @Body(new ZodValidationPipe(CategoryUpdateSchema)) dto: CategoryUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CategoryNode> {
    return this.category.update(dto, operator, req.ip ?? '');
  }

  @Post('category/sort')
  categorySort(
    @Body(new ZodValidationPipe(CategorySortSchema)) dto: CategorySortDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.category.sort(dto, operator, req.ip ?? '');
  }

  @Post('category/delete')
  categoryDelete(
    @Body(new ZodValidationPipe(CategoryIdSchema)) dto: CategoryIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.category.delete(dto, operator, req.ip ?? '');
  }
}
