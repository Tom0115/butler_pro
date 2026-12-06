import { Module } from '@nestjs/common';
import { CustomerController } from './customer.controller.js';
import { CustomerService } from './customer.service.js';
import { CustomerQueryService } from './customer-query.service.js';

@Module({
  controllers: [CustomerController],
  providers: [CustomerService, CustomerQueryService],
})
export class CustomerModule {}
