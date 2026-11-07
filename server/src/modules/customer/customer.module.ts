import { Module } from '@nestjs/common';
import { FundModule } from '../fund/fund.module.js';
import { CustomerController } from './customer.controller.js';
import { CustomerService } from './customer.service.js';


@Module({
  imports: [FundModule],
  controllers: [CustomerController],
  providers: [CustomerService],
})
export class CustomerModule {}
