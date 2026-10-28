import { Module } from '@nestjs/common';
import { CatalogUnitService } from './catalog/catalog-unit.service.js';
import { CatalogBrandService } from './catalog/catalog-brand.service.js';
import { CategoryService } from './catalog/category.service.js';
import { ProductService } from './item/product.service.js';
import { ProductQueryService } from './item/product-query.service.js';
import { ProductBatchService } from './item/product-batch.service.js';
import { ProductImportService } from './item/product-import.service.js';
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
