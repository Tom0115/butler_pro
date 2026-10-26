import { Module } from '@nestjs/common';
import { CatalogUnitService } from './catalog-unit.service.js';
import { CatalogBrandService } from './catalog-brand.service.js';
import { CategoryService } from './category.service.js';
import { ProductService } from './product.service.js';
import { ProductQueryService } from './product-query.service.js';
import { ProductBatchService } from './product-batch.service.js';
import { ProductImportService } from './product-import.service.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogBrandController } from './catalog-brand.controller.js';
import { ProductController } from './product.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';

@Module({
  imports: [InventoryModule],
  controllers: [CatalogController, CatalogBrandController, ProductController],
  providers: [
    CatalogUnitService,
    CatalogBrandService,
    CategoryService,
    ProductQueryService,
    ProductService,
    ProductBatchService,
    ProductImportService,
  ],
})
export class ProductModule {}
