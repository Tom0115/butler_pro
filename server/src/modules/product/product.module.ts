import { Module } from '@nestjs/common';
import { UnitService } from './dictionaries/unit.service.js';
import { BrandService } from './dictionaries/brand.service.js';
import { CategoryService } from './dictionaries/category.service.js';
import {
  ProductBatchService,
  ProductCreateService,
  ProductDeleteService,
  ProductInsertService,
  ProductPriceService,
  ProductQueryService,
  ProductSuggestService,
  ProductUpdateService,
} from './item/product.service.js';
import { ProductImportValidateService } from './import/product-import-validate.service.js';
import { ProductImportCommitService } from './import/product-import-commit.service.js';
import { ProductImportController } from './import/product-import.controller.js';
import { DictionariesController } from './dictionaries.controller.js';
import { ProductController } from './product.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';

@Module({
  imports: [InventoryModule],
  controllers: [DictionariesController, ProductController, ProductImportController],
  providers: [
    UnitService,
    BrandService,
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
