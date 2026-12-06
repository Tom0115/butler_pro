import { Body, Controller, Post } from '@nestjs/common';
import {
  ProductBatchCategorySchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  ProductCreateSchema,
  ProductDeleteSchema,
  ProductIdSchema,
  ProductListQuerySchema,
  ProductPriceRefsQuerySchema,
  ProductSuggestQuerySchema,
  ProductUpdatePriceSchema,
  ProductUpdateSchema,
  type BatchStatusResult,
  type ProductBatchCategoryDto,
  type ProductBatchDeleteResult,
  type ProductBatchIdsDto,
  type ProductBatchStatusDto,
  type ProductCreateDto,
  type ProductDeleteDto,
  type ProductDto,
  type ProductIdDto,
  type ProductListQuery,
  type ProductPriceHistoryResult,
  type ProductPriceRefsQuery,
  type ProductPriceRefsResult,
  type ProductSuggestQuery,
  type ProductSuggestResult,
  type ProductUpdateDto,
  type ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../../common/security/auth-context.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import { ProductBatchService } from './item/product-batch.service.js';
import { ProductCreateService } from './item/product-create.service.js';
import { ProductDeleteService } from './item/product-delete.service.js';
import { ProductPriceService } from './item/product-price.service.js';
import { ProductQueryService } from './item/product-query.service.js';
import { ProductSuggestService } from './item/product-suggest.service.js';
import { ProductUpdateService } from './item/product-update.service.js';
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
  productList(
    @Body(new ZodValidationPipe(ProductListQuerySchema)) query: ProductListQuery,
  ): Promise<{ list: ProductDto[]; total: number }> {
    return this.query.list(query);
  }

  @Post('suggest')
  productSuggest(
    @Body(new ZodValidationPipe(ProductSuggestQuerySchema)) query: ProductSuggestQuery,
  ): Promise<ProductSuggestResult> {
    return this.suggestSvc.suggest(query);
  }

  @Post('price-refs')
  productPriceRefs(
    @Body(new ZodValidationPipe(ProductPriceRefsQuerySchema)) query: ProductPriceRefsQuery,
  ): Promise<ProductPriceRefsResult> {
    return this.query.priceRefs(query);
  }

  @Post('detail')
  productDetail(@Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto): Promise<ProductDto> {
    return this.query.detail(toDbId(dto.id));
  }

  @Post('create')
  productCreate(
    @Body(new ZodValidationPipe(ProductCreateSchema)) dto: ProductCreateDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<ProductDto> {
    return this.createSvc.create(dto, operator);
  }

  @Post('update')
  productUpdate(
    @Body(new ZodValidationPipe(ProductUpdateSchema)) dto: ProductUpdateDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<ProductDto> {
    return this.updateSvc.update(dto, operator);
  }

  @Post('delete')
  productDelete(
    @Body(new ZodValidationPipe(ProductDeleteSchema)) dto: ProductDeleteDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<{ success: true }> {
    return this.deleteSvc.delete(dto, operator);
  }

  @Post('batch-category')
  productBatchCategory(
    @Body(new ZodValidationPipe(ProductBatchCategorySchema)) dto: ProductBatchCategoryDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<BatchStatusResult> {
    return this.batch.batchCategory(dto, operator);
  }

  @Post('batch-status')
  productBatchStatus(
    @Body(new ZodValidationPipe(ProductBatchStatusSchema)) dto: ProductBatchStatusDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<BatchStatusResult> {
    return this.batch.batchStatus(dto, operator);
  }

  @Post('batch-delete')
  productBatchDelete(
    @Body(new ZodValidationPipe(ProductBatchIdsSchema)) dto: ProductBatchIdsDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<ProductBatchDeleteResult> {
    return this.batch.batchDelete(dto, operator);
  }

  @Post('update-price')
  productUpdatePrice(
    @Body(new ZodValidationPipe(ProductUpdatePriceSchema)) dto: ProductUpdatePriceDto,
    @CurrentUser() operator: AuthUser,
  ): Promise<ProductDto> {
    return this.priceSvc.updatePrice(dto, operator);
  }

  @Post('price-history')
  productPriceHistory(
    @Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto,
  ): Promise<ProductPriceHistoryResult> {
    return this.query.priceHistory(dto.id);
  }
}