import { Module } from '@nestjs/common';
import { FundController } from './fund.controller.js';
import { FundService } from './fund.service.js';
import { SystemModule } from '../system/system.module.js';

@Module({
  imports: [SystemModule],
  controllers: [FundController],
  providers: [FundService],
  exports: [FundService],
})
export class FundModule {}
