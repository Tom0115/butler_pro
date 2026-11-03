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
    // 错误聚合（2026-10-22）：全局异常过滤器与运营查询端点共用同一实例
    {
      provide: ErrorAggregator,
      useFactory: (prisma: PrismaService) => new ErrorAggregator(prisma),
      inject: [PrismaService],
    },
    // 请求预算的唯一取值点：中间件（create-app 注册）、TimeoutInterceptor 与幂等守卫都读这一个数，
    // 三处各自写死 45s 就必然漂移（probe 用 REQUEST_TIMEOUT_MS=1 压到最小才能验「预算耗尽不执行」）
    {
      provide: REQUEST_TIMEOUT_TOKEN,
      useFactory: (config: ConfigService) =>
        config.get<number>('requestTimeoutMs') ?? REQUEST_TIMEOUT_MS,
      inject: [ConfigService],
    },
    // 执行顺序 = 注册顺序：Timeout 在外层才能把 handler 卡死也计入；HTTP 指标走 Express 中间件（守卫/过滤器之外，401/403/404 才收得到）
    { provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // 幂等守卫排在鉴权之后：先确认身份再占位，避免匿名请求刷满 idempotency_keys
    { provide: APP_GUARD, useClass: IdempotencyGuard },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule {}

