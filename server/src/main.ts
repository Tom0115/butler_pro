import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { PrismaService } from './modules/prisma/prisma.service.js';
import { logger } from './common/logger';

/** 请求体上限（见 bootstrap 内注释；与 nginx client_max_body_size 10m 不冲突） */
const BODY_LIMIT = '2mb';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['log', 'warn', 'error'],
    // 关掉 Nest 默认的 body 解析，改用下面显式配置的上限（默认仅 100KB）
    bodyParser: false,
  });
  const config = app.get(ConfigService);

  // 安全响应头（2026-10-21 审计）：此前一个都没有（实测 X-Content-Type-Options /
  // X-Frame-Options / CSP 全缺）。即便内网部署，nosniff 与 frame-ancestors 也挡住
  // MIME 嗅探与点击劫持。
  //
  // **默认部署是「内网 IP + 80 纯 HTTP」**（见 DEPLOY.md），所以两处必须按 HTTPS_ENABLED 开关：
  // - HSTS：HTTP 站点发它会把浏览器钉到 https://，而服务端无 TLS → 整站打不开
  // - CSP 的 upgrade-insecure-requests：会把同源子资源请求改写为 https:// → 资源加载失败
  // 只有公网 + TLS 部署（HTTPS_ENABLED=true）才开这两项。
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

  // 请求体上限（2026-10-21 审计）：Nest/body-parser 默认 100KB，而商品导入契约允许
  // 1000 行——按各字段上限估算最坏合法体积约 1.26MB（典型 215KB），默认值会让
  // 约 480 行以上必然失败，且 PayloadTooLargeError 会被全局过滤器误报成 500"系统繁忙"。
  // 取 2MB：覆盖最坏合法值并留余量，同时远低于 nginx 的 client_max_body_size 10m。
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: BODY_LIMIT, extended: true });

  // 启动自检（2026-10-21 审计）：会话时区必须是 UTC，否则拒绝启动。
  // 时区错位的表现是"数据整体错 8 小时但界面看不出来"，静默错误的代价远高于启动失败。
  await app.get(PrismaService).assertSessionTimezone();

  app.setGlobalPrefix('api');
  // 不开 CORS：dev 走 Vite 代理、prod 走 nginx 反代均为同源
  app.enableShutdownHooks(); // 优雅停机：Docker stop 时收尾在途请求并断开数据库

  // requestId：贯穿日志并写入响应头 X-Request-Id（见需求文档 api.md 请求追踪）
  const httpAdapter = app.getHttpAdapter().getInstance();
  httpAdapter.use(requestIdMiddleware);

  // nginx 反代时信任一跳代理头，req.ip 还原为真实客户端（dev 直连不受影响）
  if (config.get<boolean>('trustProxy')) {
    httpAdapter.set('trust proxy', 1);
  }
  const port = config.get<number>('port') ?? 3000;
  await app.listen(port);
  logger.info(
    `server started at http://localhost:${port}/api（HTTPS 模式：${httpsEnabled ? '开' : '关'}）`,
  );
}

void bootstrap();
