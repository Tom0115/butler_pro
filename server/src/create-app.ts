import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { requestDeadlineMiddleware } from './common/middleware/request-deadline.js';
import { REQUEST_TIMEOUT_MS } from './common/interceptors/timeout.interceptor.js';
import { httpMetricsMiddleware } from './common/metrics/http-metrics.middleware.js';
import { PrismaService } from './modules/prisma/prisma.service.js';

// 请求体上限（见 createApp 内注释；与 nginx client_max_body_size 10m 不冲突）
const BODY_LIMIT = '2mb';

// 装配完整 HTTP 应用（不监听）：探针必须验真实装配，复制一份等于测副本——删掉一行接线探针照样全绿，而线上告警是死规则
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['log', 'warn', 'error'],
    // 关掉 Nest 默认的 body 解析，改用下面显式配置的上限（默认仅 100KB）
    bodyParser: false,
  });
  const config = app.get(ConfigService);

  // 安全响应头：HSTS / CSP upgrade-insecure-requests 只随 HTTPS_ENABLED 开——默认内网纯 HTTP 发了会把浏览器钉到不存在的 https
  const httpsEnabled = config.get<boolean>('httpsEnabled') ?? false;
  app.use(
    helmet({
      // HTTP 部署：不发 HSTS（否则后续访问被强制升级到不存在的 HTTPS）
      hsts: httpsEnabled,
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          scriptSrc: ["'self'"],
          // naive-ui / Vue 运行时注入 style 属性与 <style>，必须允许内联样式
          styleSrc: ["'self'", "'unsafe-inline'"],
          // 打印与导出用到 data:（内联图）与 blob:（导出文件下载）
          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
          // 仅 HTTPS 部署才加：HTTP 站点加它会导致子资源被升级到 https:// 而加载失败
          ...(httpsEnabled ? { upgradeInsecureRequests: [] } : {}),
        },
      },
      // 同源部署（dev 走 Vite 代理、prod 走 nginx 反代），无需放开跨源资源策略
      crossOriginResourcePolicy: { policy: 'same-origin' },
      frameguard: { action: 'deny' },
    }),
  );

  // requestId + 指标必须注册在 bodyParser 之前：413/400 在解析阶段就失败，注册在之后拿不到（实测 3MB 请求无 X-Request-Id、指标缺失）
  const httpAdapter = app.getHttpAdapter().getInstance();
  // requestId：贯穿日志并写入响应头 X-Request-Id（见需求文档 api.md 请求追踪）
  httpAdapter.use(requestIdMiddleware);

  // 请求预算（2026-11-03）：必须在**所有守卫之前**盖时间戳——Express 中间件先于 Nest 守卫执行，
  // 而 45s 原本从 TimeoutInterceptor 订阅那刻起算，守卫里的 3 次 DB 往返完全在时钟之外。
  // 紧跟在 requestId 之后，预算耗尽的 warn 才带得上 rid
  httpAdapter.use(
    requestDeadlineMiddleware(config.get<number>('requestTimeoutMs') ?? REQUEST_TIMEOUT_MS),
  );

  // HTTP 指标必须在 Guard/过滤器之外（401/403/404 收不到，异常路径 status 还是 200 → 5xx 恒 0）；置于 requestId 之后让慢日志带 rid
  httpAdapter.use(httpMetricsMiddleware);

  // 请求体上限 2MB：默认 100KB 会让约 480 行以上的合法导入必然失败（最坏合法约 1.26MB），同时远离 nginx 的 10m
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: BODY_LIMIT, extended: true });

  // 启动自检：会话时区不是 UTC 就拒绝启动——时区错位表现为“数据整体错 8 小时但界面看不出来”
  await app.get(PrismaService).assertSessionTimezone();

  app.setGlobalPrefix('api');
  // 不开 CORS：dev 走 Vite 代理、prod 走 nginx 反代，均同源
  app.enableShutdownHooks(); // 优雅停机：Docker stop 时收尾在途请求并断开数据库

  // nginx 反代时信任一跳代理头，req.ip 还原为真实客户端（dev 直连不受影响）
  if (config.get<boolean>('trustProxy')) {
    httpAdapter.set('trust proxy', 1);
  }

  return app;
}
