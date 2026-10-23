import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import configuration from './config/configuration.js';
import { ResponseInterceptor } from './common/interceptors/response.interceptor.js';
import { TimeoutInterceptor } from './common/interceptors/timeout.interceptor.js';
import { MetricsInterceptor } from './common/interceptors/metrics.interceptor.js';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter.js';
import { PrismaModule } from './modules/prisma/prisma.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { SystemModule } from './modules/system/system.module.js';
import { ProductModule } from './modules/product/product.module.js';
import { PartnerModule } from './modules/partner/partner.module.js';
import { SaleModule } from './modules/sale/sale.module.js';
import { PurchaseModule } from './modules/purchase/purchase.module.js';
import { FundModule } from './modules/fund/fund.module.js';
import { ReportModule } from './modules/report/report.module.js';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from './modules/auth/guards/permissions.guard.js';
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
    PartnerModule,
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
    // 执行顺序 = 注册顺序：Timeout → Metrics → Response。
    // Timeout 在最外层才能把「handler 卡死」也纳入计时；Metrics 在 Response 外层
    // 才能统计到真实状态码（Response 会改 201→200）。
    // GlobalExceptionFilter 必须显式注入 ErrorAggregator（APP_FILTER 的 useClass
    // 走 DI，构造函数参数会自动解析——见 filters/http-exception.filter.ts）。
    { provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor },
    { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    // 幂等守卫排在鉴权之后：先确认身份再占位，避免匿名请求刷满 idempotency_keys
    { provide: APP_GUARD, useClass: IdempotencyGuard },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule {}

