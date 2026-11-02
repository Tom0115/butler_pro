import { Module } from '@nestjs/common';
import { FundModule } from '../fund/fund.module.js';
import { CustomerController } from './customer.controller.js';
import { CustomerService } from './customer.service.js';

// 客户档案模块（REQUIREMENTS 5.7）：客户只服务销售归属与开票抬头；列表余额/欠款筛选经 FundService 推导（零存储）。
@Module({
  imports: [FundModule],
  controllers: [CustomerController],
  providers: [CustomerService],
})
export class CustomerModule {}
