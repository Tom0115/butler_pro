import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  ProductListQuerySchema,
  ProductIdSchema,
  ProductDuplicateCheckSchema,
  ProductCreateSchema,
  ProductUpdateSchema,
  ProductBatchCategorySchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  ProductBatchPricePreviewSchema,
  ProductBatchPricePlanSchema,
  ProductImportSchema,
  BrandEnsureSchema,
  type BrandEnsureDto,
  type BrandEnsureResult,
  type ProductBatchCategoryDto,
  type ProductBatchDeleteResult,
  type ProductBatchIdsDto,
  type ProductBatchPricePreviewDto,
  type ProductBatchPricePlanDto,
  type ProductBatchPricePreviewResult,
  type ProductBatchPriceResult,
  type ProductBatchStatusDto,
  type ProductCreateDto,
  type ProductDuplicateCheckDto,
  type ProductDuplicateCheckResult,
  type ProductDto,
  type ProductIdDto,
  type ProductImportDto,
  type ProductImportResult,
  type ProductListQuery,
  type ProductNextCodeDto,
  type ProductUpdateDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RequirePermissions, CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { ProductService } from './product.service.js';
import { ProductQueryService } from './product-query.service.js';
import { ProductBatchService } from './product-batch.service.js';
import { ProductImportService } from './product-import.service.js';
import { CatalogService } from './catalog.service.js';

/**
 * 商品管理端点（契约见 api-contracts/product.ts）：
 * 查看/搜索 = product.view；建档/编辑/删除 = product.manage；
 * 删除保护与防重拦截在 service 层落地；批量操作（移至分类/启停/删除）走 ProductBatchService。
 * 品牌/单位选项与随手建走 CatalogService（品牌/单位归基础资料服务，路径不变）；
 * Excel 导入走 ProductImportService；读端点（列表/详情/下一编码/防重）走 ProductQueryService。
 */
@Controller('product')
export class ProductController {
  constructor(
    private readonly query: ProductQueryService,
    private readonly product: ProductService,
    private readonly batch: ProductBatchService,
    private readonly productImport: ProductImportService,
    private readonly catalog: CatalogService,
  ) {}

  @Post('list')
  @RequirePermissions('product.view')
  list(
    @Body(new ZodValidationPipe(ProductListQuerySchema)) query: ProductListQuery,
    @CurrentUser() operator: JwtUserPayload,
  ): Promise<{ list: ProductDto[]; total: number }> {
    return this.query.list(query, operator);
  }

  @Post('next-code')
  @RequirePermissions('product.view')
  nextCode(): Promise<ProductNextCodeDto> {
    return this.query.nextCode();
  }

  @Post('duplicate-check')
  @RequirePermissions('product.view')
  duplicateCheck(
    @Body(new ZodValidationPipe(ProductDuplicateCheckSchema))
    dto: ProductDuplicateCheckDto,
  ): Promise<ProductDuplicateCheckResult> {
    return this.query.duplicateCheck(dto);
  }

  @Post('detail')
  @RequirePermissions('product.view')
  detail(
    @Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto,
    @CurrentUser() operator: JwtUserPayload,
  ): Promise<ProductDto> {
    return this.query.detail(dto.id, operator);
  }

  @Post('create')
  @RequirePermissions('product.manage')
  create(
    @Body(new ZodValidationPipe(ProductCreateSchema)) dto: ProductCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductDto> {
    return this.product.create(dto, operator, req.ip ?? '');
  }

  @Post('update')
  @RequirePermissions('product.manage')
  update(
    @Body(new ZodValidationPipe(ProductUpdateSchema)) dto: ProductUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductDto> {
    return this.product.update(dto.id, dto, operator, req.ip ?? '');
  }

  @Post('delete')
  @RequirePermissions('product.manage')
  delete(
    @Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.product.delete(dto.id, operator, req.ip ?? '');
  }

  @Post('batch-category')
  @RequirePermissions('product.manage')
  batchCategory(
    @Body(new ZodValidationPipe(ProductBatchCategorySchema)) dto: ProductBatchCategoryDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ updated: number }> {
    return this.batch.batchCategory(dto, operator, req.ip ?? '');
  }

  @Post('batch-status')
  @RequirePermissions('product.manage')
  batchStatus(
    @Body(new ZodValidationPipe(ProductBatchStatusSchema)) dto: ProductBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ updated: number }> {
    return this.batch.batchStatus(dto, operator, req.ip ?? '');
  }

  @Post('batch-delete')
  @RequirePermissions('product.manage')
  batchDelete(
    @Body(new ZodValidationPipe(ProductBatchIdsSchema)) dto: ProductBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductBatchDeleteResult> {
    return this.batch.batchDelete(dto, operator, req.ip ?? '');
  }

  // 批量改价（向导式两端点）：preview = 同源计算 + 分页明细/汇总；execute = 单事务原子落库。
  // 路由权限统一 product.manage；进货价目标的 product.cost 在 service 层字段级校验（铁律 12）

  @Post('batch-price/preview')
  @RequirePermissions('product.manage')
  batchPricePreview(
    @Body(new ZodValidationPipe(ProductBatchPricePreviewSchema)) dto: ProductBatchPricePreviewDto,
    @CurrentUser() operator: JwtUserPayload,
  ): Promise<ProductBatchPricePreviewResult> {
    return this.batch.batchPricePreview(dto, operator);
  }

  @Post('batch-price/execute')
  @RequirePermissions('product.manage')
  batchPriceExecute(
    @Body(new ZodValidationPipe(ProductBatchPricePlanSchema)) dto: ProductBatchPricePlanDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductBatchPriceResult> {
    return this.batch.batchPriceExecute(dto, operator, req.ip ?? '');
  }

  @Post('brand/options')
  @RequirePermissions('product.view')
  brandOptions(@Body() body: { keyword?: string } | undefined) {
    return this.catalog.brandOptions(body?.keyword);
  }

  @Post('brand/ensure')
  @RequirePermissions('product.manage')
  brandEnsure(
    @Body(new ZodValidationPipe(BrandEnsureSchema)) dto: BrandEnsureDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<BrandEnsureResult> {
    return this.catalog.brandEnsure(dto, operator, req.ip ?? '');
  }

  @Post('unit/options')
  @RequirePermissions('product.view')
  unitOptions() {
    return this.catalog.unitOptions();
  }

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
