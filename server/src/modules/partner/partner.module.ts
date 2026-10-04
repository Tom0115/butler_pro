import { Module } from '@nestjs/common';
import { PartnerController } from './partner.controller.js';
import { PartnerService } from './partner.service.js';

/**
 * 客户档案模块（REQUIREMENTS 5.7）：客户只服务销售归属与开票抬头。
 * 2026-10-04 精简：供应商随采购/资金域退役；余额/账龄/对账单随资金域退役。
 */
@Module({
  controllers: [PartnerController],
  providers: [PartnerService],
})
export class PartnerModule {}
