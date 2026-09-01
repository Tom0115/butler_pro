import { Module } from '@nestjs/common';
import { CatalogService } from './catalog.service.js';
import { CategoryService } from './category.service.js';
import { CatalogController } from './catalog.controller.js';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, CategoryService],
})
export class ProductModule {}
