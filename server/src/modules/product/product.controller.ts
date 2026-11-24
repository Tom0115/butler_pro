import { Body, Controller, Post } from '@nestjs/common';
import {
  ProductListQuerySchema,
  ProductSuggestQuerySchema,
  ProductPriceRefsQuerySchema,
  ProductIdSchema,
  ProductCreateSchema,
  ProductUpdateSchema,
  ProductUpdatePriceSchema,
  ProductDeleteSchema,
  ProductBatchCategorySchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  type ProductBatchCategoryDto,
  type ProductBatchCategoryResult,
  type ProductBatchDeleteResult,
  type ProductBatchIdsDto,
  type ProductBatchStatusDto,
  type ProductBatchStatusResult,
  type ProductCreateDto,
  type ProductDeleteDto,
  type ProductDto,
  type ProductIdDto,
  type ProductListQuery,
  type ProductPriceHistoryResult,
  type ProductSuggestQuery,
  type ProductSuggestResult,
  type ProductPriceRefsQuery,
  type ProductPriceRefsResult,
  type ProductUpdateDto,
  type ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.decorators.js';
import { ProductCreateService } from './item/product-create.service.js';
import { ProductUpdateService } from './item/product-update.service.js';
import { ProductPriceService } from './item/product-price.service.js';
import { ProductDeleteService } from './item/product-delete.service.js';
import { ProductQueryService } from './item/product-query.service.js';
import { ProductSuggestService } from './item/product-suggest.service.js';
import { ProductBatchService } from './item/product-batch.service.js';
import { toDbId } from '../../common/utils/wire-id.js';

@Controller('product')
export class ProductController {
  constructor(
    private readonly query: ProductQueryService,
    private readonly suggestSvc: ProductSuggestService,
    private readonly createSvc: ProductCreateService,
    private readonly updateSvc: ProductUpdateService,
    private readonly priceSvc: ProductPriceService,
    private readonly deleteSvc: ProductDeleteService,
    private readonly batch: ProductBatchService,
  ) {}

  @Post('list')
  list(
    @Body(new ZodValidationPipe(ProductListQuerySchema)) query: ProductListQuery,
  ): Promise<{ list: ProductDto[]; total: number }> {
    return this.query.list(query);
  }

  @Post('suggest')
  suggest(
    @Body(new ZodValidationPipe(ProductSuggestQuerySchema)) query: ProductSuggestQuery,
  ): Promise<ProductSuggestResult> {
    return this.suggestSvc.suggest(query);
  }

  @Post('price-refs')
  priceRefs(
    @Body(new ZodValidationPipe(ProductPriceRefsQuerySchema)) query: ProductPriceRefsQuery,
  ): Promise<ProductPriceRefsResult> {
    return this.query.priceRefs(query);
  }

  @Post('detail')
  detail(@Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto): Promise<ProductDto> {
    return this.query.detail(toDbId(dto.id));
  }

  @Post('create')
  create(
    @Body(new ZodValidationPipe(ProductCreateSchema)) dto: ProductCreateDto,
    @CurrentUser() operator: AuthUser,

  ): Promise<ProductDto> {
    return this.createSvc.create(dto, operator);
  }

  @Post('update')
  update(
    @Body(new ZodValidationPipe(ProductUpdateSchema)) dto: ProductUpdateDto,
    @CurrentUser() operator: AuthUser,

  ): Promise<ProductDto> {
    return this.updateSvc.update(dto, operator);
  }

  @Post('delete')
  delete(
    @Body(new ZodValidationPipe(ProductDeleteSchema)) dto: ProductDeleteDto,
    @CurrentUser() operator: AuthUser,

  ): Promise<{ success: true }> {
    return this.deleteSvc.delete(dto, operator);
  }

  @Post('batch-category')
  batchCategory(
    @Body(new ZodValidationPipe(ProductBatchCategorySchema)) dto: ProductBatchCategoryDto,
    @CurrentUser() operator: AuthUser,

  ): Promise<ProductBatchCategoryResult> {
    return this.batch.batchCategory(dto, operator);
  }

  @Post('batch-status')
  batchStatus(
    @Body(new ZodValidationPipe(ProductBatchStatusSchema)) dto: ProductBatchStatusDto,
    @CurrentUser() operator: AuthUser,

  ): Promise<ProductBatchStatusResult> {
    return this.batch.batchStatus(dto, operator);
  }

  @Post('batch-delete')
  batchDelete(
    @Body(new ZodValidationPipe(ProductBatchIdsSchema)) dto: ProductBatchIdsDto,
    @CurrentUser() operator: AuthUser,

  ): Promise<ProductBatchDeleteResult> {
    return this.batch.batchDelete(dto, operator);
  }

  @Post('update-price')
  updatePrice(
    @Body(new ZodValidationPipe(ProductUpdatePriceSchema)) dto: ProductUpdatePriceDto,
    @CurrentUser() operator: AuthUser,

  ): Promise<ProductDto> {
    return this.priceSvc.updatePrice(dto, operator);
  }

  @Post('price-history')
  priceHistory(
    @Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto,
  ): Promise<ProductPriceHistoryResult> {
    return this.query.priceHistory(dto.id);
  }
}