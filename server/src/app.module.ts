import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import configuration from './config/configuration.js';
import { ResponseInterceptor } from './common/interceptors/response.interceptor.js';
import { TimeoutInterceptor, REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_TOKEN } from './common/interceptors/timeout.interceptor.js';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter.js';
import { PrismaModule } from './modules/prisma/prisma.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { SystemModule } from './modules/system/system.module.js';
import { ProductModule } from './modules/product/product.module.js';
import { CustomerModule } from './modules/customer/customer.module.js';
import { SaleModule } from './modules/sale/sale.module.js';
import { PurchaseModule } from './modules/purchase/purchase.module.js';
import { FundModule } from './modules/fund/fund.module.js';
import { ReportModule } from './modules/report/report.module.js';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard.js';
import { IdempotencyGuard } from './common/idempotency/idempotency.guard.js';
import { HealthController } from './modules/health/health.controller.js';
import { MetricsController } from './modules/metrics/metrics.controller.js';
import { PrismaService } from './modules/prisma/prisma.service.js';
import { ErrorAggregator } from './common/metrics/error-aggregator.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    PrismaModule,
    AuthModule,
    SystemModule,
    ProductModule,
    CustomerModule,
    SaleModule,
    PurchaseModule,
    FundModule,
    ReportModule,
  ],
  controllers: [HealthController, MetricsController],
  providers: [

    {
      provide: ErrorAggregator,
      useFactory: (prisma: PrismaService) => new ErrorAggregator(prisma),
      inject: [PrismaService],
    },


    {
      provide: REQUEST_TIMEOUT_TOKEN,
      useFactory: (config: ConfigService) =>
        config.get<number>('requestTimeoutMs') ?? REQUEST_TIMEOUT_MS,
      inject: [ConfigService],
    },

    { provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_GUARD, useClass: JwtAuthGuard },

    { provide: APP_GUARD, useClass: IdempotencyGuard },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule {}

