import { Module } from '@nestjs/common';
import { PartnerController } from './partner.controller.js';
import { PartnerService } from './partner.service.js';
import { FundModule } from '../fund/fund.module.js';

/**
 * 往来单位模块（REQUIREMENTS 5.7）：供应商/客户档案，独立于商品域——
 * 商品对它仅一个可空默认供应商引用，采购/销售/资金才是强消费方。
 * 客户列表余额走 FundModule 的 FundBalanceService 推导。
 */
@Module({
  imports: [FundModule],
  controllers: [PartnerController],
  providers: [PartnerService],
})
export class PartnerModule {}
