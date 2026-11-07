import { Module } from '@nestjs/common';
import { MasterDataUnitService } from './master-data/master-data-unit.service.js';
import { MasterDataBrandService } from './master-data/master-data-brand.service.js';
import { MasterDataCategoryService } from './master-data/master-data-category.service.js';
import { ProductService } from './item/product.service.js';
import { ProductQueryService } from './item/read/product-query.service.js';
import { ProductInsertService } from './item/write/product-insert.service.js';
import { ProductBatchService } from './item/lifecycle/product-batch.service.js';
import { ProductImportService } from './item/lifecycle/product-import.service.js';
import { MasterDataController } from './master-data.controller.js';
import { ProductController } from './product.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';

@Module({
  imports: [InventoryModule],
  controllers: [MasterDataController, ProductController],
  providers: [
    MasterDataUnitService,
    MasterDataBrandService,
    MasterDataCategoryService,
    ProductQueryService,
    ProductInsertService,
    ProductService,
    ProductBatchService,
    ProductImportService,
  ],
})
export class ProductModule {}
