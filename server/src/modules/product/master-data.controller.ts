// 基础资料端点：品牌 + 单位 + 分类，路径 /product/brand|unit|category/*（2026-11-02 起无权限码，登录即可查看与管理）。
import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  BrandIdSchema,
  BrandEnsureSchema,
  BrandBatchIdsSchema,
  BrandBatchStatusSchema,
  BrandListQuerySchema,
  BrandOptionsQuerySchema,
  BrandSaveSchema,
  BrandUpdateSchema,
  BrandDetailSchema,
  type BrandBatchIdsDto,
  type BrandBatchStatusDto,
  type BrandDto,
  type BrandEnsureDto,
  type BrandEnsureResult,
  type BrandIdDto,
  type BrandListQuery,
  type BrandOptionsQuery,
  type BrandSaveDto,
  type BrandUpdateDto,
  type BrandDetailDto,
  CategoryIdSchema,
  CategorySaveSchema,
  CategoryUpdateSchema,
  CategorySortSchema,
  CategoryTreeQuerySchema,
  UnitBatchIdsSchema,
  UnitBatchStatusSchema,
  UnitCreateSchema,
  UnitDetailSchema,
  UnitIdSchema,
  UnitListQuerySchema,
  UnitUpdateSchema,
  type CategoryIdDto,
  type CategoryNode,
  type CategorySaveDto,
  type CategoryUpdateDto,
  type CategorySortDto,
  type CategoryTreeQuery,
  type UnitBatchDeleteResult,
  type UnitBatchIdsDto,
  type UnitBatchStatusDto,
  type UnitBatchStatusResult,
  type UnitCreateDto,
  type UnitDetailDto,
  type UnitDto,
  type UnitIdDto,
  type UnitListQuery,
  type UnitUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../common/idempotency/idempotency.decorator.js';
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
  @Idempotent()
  brandCreate(
    @Body(new ZodValidationPipe(BrandSaveSchema)) dto: BrandSaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandDto> {
    return this.brand.create(dto, operator, req.ip ?? '');
  }

  @Post('brand/update')
  @Idempotent()
  brandUpdate(
    @Body(new ZodValidationPipe(BrandUpdateSchema)) dto: BrandUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandDto> {
    return this.brand.update(dto, operator, req.ip ?? '');
  }

  @Post('brand/delete')
  @Idempotent()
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

  // 单条详情：编辑冲突后的「重新加载最新数据」与只读详情用（读接口，不带幂等键）
  @Post('brand/detail')
  brandDetail(@Body(new ZodValidationPipe(BrandDetailSchema)) dto: BrandDetailDto): Promise<BrandDto> {
    return this.brand.detail(dto);
  }

  @Post('brand/batch-status')
  @Idempotent()
  brandBatchStatus(
    @Body(new ZodValidationPipe(BrandBatchStatusSchema)) dto: BrandBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.batchStatus(dto, operator, req.ip ?? '');
  }

  @Post('brand/batch-delete')
  @Idempotent()
  brandBatchDelete(
    @Body(new ZodValidationPipe(BrandBatchIdsSchema)) dto: BrandBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.brand.batchDelete(dto, operator, req.ip ?? '');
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
  @Idempotent()
  unitCreate(
    @Body(new ZodValidationPipe(UnitCreateSchema)) dto: UnitCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitDto> {
    return this.unit.create(dto, operator, req.ip ?? '');
  }

  @Post('unit/update')
  @Idempotent()
  unitUpdate(
    @Body(new ZodValidationPipe(UnitUpdateSchema)) dto: UnitUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitDto> {
    return this.unit.update(dto, operator, req.ip ?? '');
  }

  // 单条详情：编辑冲突后的「重新加载最新数据」用（读接口，不带幂等键）
  @Post('unit/detail')
  unitDetail(@Body(new ZodValidationPipe(UnitDetailSchema)) dto: UnitDetailDto): Promise<UnitDto> {
    return this.unit.detail(dto);
  }

  @Post('unit/delete')
  @Idempotent()
  unitDelete(
    @Body(new ZodValidationPipe(UnitIdSchema)) dto: UnitIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.unit.delete(dto, operator, req.ip ?? '');
  }

  // 批量启停 / 批量删除：改数据，走管理权限（与品牌 batch-* 同口径）
  @Post('unit/batch-status')
  @Idempotent()
  unitBatchStatus(
    @Body(new ZodValidationPipe(UnitBatchStatusSchema)) dto: UnitBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<UnitBatchStatusResult> {
    return this.unit.batchStatus(dto, operator, req.ip ?? '');
  }

  @Post('unit/batch-delete')
  @Idempotent()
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
  @Idempotent()
  categoryCreate(
    @Body(new ZodValidationPipe(CategorySaveSchema)) dto: CategorySaveDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<CategoryNode> {
    return this.category.create(dto, operator, req.ip ?? '');
  }

  @Post('category/update')
  @Idempotent()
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
  @Idempotent()
  categoryDelete(
    @Body(new ZodValidationPipe(CategoryIdSchema)) dto: CategoryIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ) {
    return this.category.delete(dto, operator, req.ip ?? '');
  }
}
