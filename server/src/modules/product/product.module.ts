import { Module } from '@nestjs/common';
import { CatalogService } from './catalog.service.js';
import { CategoryService } from './category.service.js';
import { ProductService } from './product.service.js';
import { ProductBatchService } from './product-batch.service.js';
import { ProductImportService } from './product-import.service.js';
import { PartnerService } from './partner.service.js';
import { CatalogController } from './catalog.controller.js';
import { ProductController } from './product.controller.js';
import { PartnerController } from './partner.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { FundModule } from '../fund/fund.module.js';

@Module({
  imports: [InventoryModule, FundModule],
  controllers: [CatalogController, ProductController, PartnerController],
  providers: [
    CatalogService,
    CategoryService,
    ProductService,
    ProductBatchService,
    PartnerService,
    ProductImportService,
  ],
})
export class ProductModule {}
