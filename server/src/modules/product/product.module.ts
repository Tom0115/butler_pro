import { Module } from '@nestjs/common';
import { MasterDataUnitService } from './master-data/master-data-unit.service.js';
import { MasterDataBrandService } from './master-data/master-data-brand.service.js';
import { MasterDataCategoryService } from './master-data/master-data-category.service.js';
import { ProductCreateService } from './item/product-create.service.js';
import { ProductUpdateService } from './item/product-update.service.js';
import { ProductPriceService } from './item/product-price.service.js';
import { ProductDeleteService } from './item/product-delete.service.js';
import { ProductQueryService } from './item/product-query.service.js';
import { ProductSuggestService } from './item/product-suggest.service.js';
import { ProductInsertService } from './item/product-insert.service.js';
import { ProductBatchService } from './item/product-batch.service.js';
import { ProductImportValidateService } from './import/product-import-validate.service.js';
import { ProductImportCommitService } from './import/product-import-commit.service.js';
import { ProductImportController } from './import/product-import.controller.js';
import { MasterDataController } from './master-data.controller.js';
import { ProductController } from './product.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';

@Module({
  imports: [InventoryModule],
  controllers: [MasterDataController, ProductController, ProductImportController],
  providers: [
    MasterDataUnitService,
    MasterDataBrandService,
    MasterDataCategoryService,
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
