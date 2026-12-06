import { Module } from '@nestjs/common';
import { UnitService } from './dictionaries/unit.service.js';
import { UnitQueryService } from './dictionaries/unit-query.service.js';
import { BrandService } from './dictionaries/brand.service.js';
import { BrandQueryService } from './dictionaries/brand-query.service.js';
import { CategoryService } from './dictionaries/category.service.js';
import { ProductCreateService } from './item/product-create.service.js';
import { ProductInsertService } from './item/product-insert.service.js';
import { ProductDeleteService } from './item/product-delete.service.js';
import { ProductPriceService } from './item/product-price.service.js';
import { ProductUpdateService } from './item/product-update.service.js';
import { ProductQueryService } from './item/product-query.service.js';
import { ProductSuggestService } from './item/product-suggest.service.js';
import { ProductBatchService } from './item/product-batch.service.js';
import { ProductImportValidateService } from './import/product-import-validate.service.js';
import { ProductImportCommitService } from './import/product-import-commit.service.js';
import { ProductImportController } from './import/product-import.controller.js';
import { DictionariesController } from './dictionaries.controller.js';
import { ProductController } from './product.controller.js';

@Module({
  controllers: [DictionariesController, ProductController, ProductImportController],
  providers: [
    UnitService,
    UnitQueryService,
    BrandService,
    BrandQueryService,
    CategoryService,
    ProductQueryService,
    ProductSuggestService,
    ProductInsertService,
    ProductCreateService,
    ProductUpdateService,
    ProductPriceService,
    ProductDeleteService,
    ProductBatchService,
    ProductImportValidateService,
    ProductImportCommitService,
  ],
})
export class ProductModule {}
