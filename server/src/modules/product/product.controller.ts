import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  ProductListQuerySchema,
  ProductIdSchema,
  ProductCreateSchema,
  ProductUpdateSchema,
  ProductUpdatePriceSchema,
  ProductDeleteSchema,
  ProductBatchCategorySchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  ProductImportSchema,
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
  type ProductImportDto,
  type ProductImportResult,
  type ProductListQuery,
  type ProductPriceHistoryResult,
  type ProductUpdateDto,
  type ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../common/idempotency/idempotency.decorator.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { ProductService } from './item/product.service.js';
import { ProductQueryService } from './item/read/product-query.service.js';
import { ProductBatchService } from './item/lifecycle/product-batch.service.js';
import { ProductImportService } from './item/lifecycle/product-import.service.js';
import { MasterDataUnitService } from './master-data/master-data-unit.service.js';

@Controller('product')
export class ProductController {
  constructor(
    private readonly query: ProductQueryService,
    private readonly product: ProductService,
    private readonly batch: ProductBatchService,
    private readonly productImport: ProductImportService,
    private readonly unit: MasterDataUnitService,
  ) {}

  @Post('list')
  list(
    @Body(new ZodValidationPipe(ProductListQuerySchema)) query: ProductListQuery,
  ): Promise<{ list: ProductDto[]; total: number }> {
    return this.query.list(query);
  }

  @Post('detail')
  detail(@Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto): Promise<ProductDto> {
    return this.query.detail(dto.id);
  }

  @Post('create')
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(ProductCreateSchema)) dto: ProductCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductDto> {
    return this.product.create(dto, operator, req.ip ?? '');
  }

  @Post('update')
  @Idempotent()
  update(
    @Body(new ZodValidationPipe(ProductUpdateSchema)) dto: ProductUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductDto> {
    return this.product.update(dto, operator, req.ip ?? '');
  }

  @Post('delete')
  @Idempotent()
  delete(
    @Body(new ZodValidationPipe(ProductDeleteSchema)) dto: ProductDeleteDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.product.delete(dto, operator, req.ip ?? '');
  }

  @Post('batch-category')
  @Idempotent()
  batchCategory(
    @Body(new ZodValidationPipe(ProductBatchCategorySchema)) dto: ProductBatchCategoryDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductBatchCategoryResult> {
    return this.batch.batchCategory(dto, operator, req.ip ?? '');
  }

  @Post('batch-status')
  @Idempotent()
  batchStatus(
    @Body(new ZodValidationPipe(ProductBatchStatusSchema)) dto: ProductBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductBatchStatusResult> {
    return this.batch.batchStatus(dto, operator, req.ip ?? '');
  }

  @Post('batch-delete')
  @Idempotent()
  batchDelete(
    @Body(new ZodValidationPipe(ProductBatchIdsSchema)) dto: ProductBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductBatchDeleteResult> {
    return this.batch.batchDelete(dto, operator, req.ip ?? '');
  }

  @Post('update-price')
  @Idempotent()
  updatePrice(
    @Body(new ZodValidationPipe(ProductUpdatePriceSchema)) dto: ProductUpdatePriceDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductDto> {
    return this.product.updatePrice(dto, operator, req.ip ?? '');
  }

  @Post('price-history')
  priceHistory(
    @Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto,
  ): Promise<ProductPriceHistoryResult> {
    return this.query.priceHistory(dto.id);
  }

  @Post('sale-avg')
  saleAvg(@Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto) {
    return this.query.saleAvg(dto.id);
  }

  @Post('unit/options')
  unitOptions() {
    return this.unit.options();
  }

  @Post('import')
  @Idempotent()
  import(
    @Body(new ZodValidationPipe(ProductImportSchema)) dto: ProductImportDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductImportResult> {
    return this.productImport.import(dto.rows, operator, req.ip ?? '');
  }
}
