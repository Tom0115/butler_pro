import { Module } from '@nestjs/common';
import { FundModule } from '../fund/fund.module.js';
import { PartnerController } from './partner.controller.js';
import { PartnerService } from './partner.service.js';

/**
 * 客户档案模块（REQUIREMENTS 5.7）：客户只服务销售归属与开票抬头。
 * 2026-10-13 资金往来回归：列表余额/欠款筛选经 FundService 推导（零存储）。
 */
@Module({
  imports: [FundModule],
  controllers: [PartnerController],
  providers: [PartnerService],
})
export class PartnerModule {}
