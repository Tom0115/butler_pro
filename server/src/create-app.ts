import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { httpMetricsMiddleware } from './common/metrics/http-metrics.middleware.js';
import { PrismaService } from './modules/prisma/prisma.service.js';

// 请求体上限（见 createApp 内注释；与 nginx client_max_body_size 10m 不冲突）
const BODY_LIMIT = '2mb';

/**
 * 装配完整的 HTTP 应用（**不监听端口**）。
 *
 * 为什么从 main.ts 抽出来（2026-10-27 审计补口）：告警自检探针
 * `scripts/alert-wiring-probe.ts` 必须验证**真实**的装配结果——安全头、body 上限、
 * 全局前缀、中间件顺序、指标接线。若探针自己复制一遍 `app.use(...)`，它只是在测
 * 自己那份副本：哪天有人删掉 `httpAdapter.use(httpMetricsMiddleware)`，探针依然全绿，
 * 而线上告警继续是死规则（这正是本轮审计发现的问题形态）。
 * 因此装配逻辑只允许存在这一处：main.ts 与探针共用。
 */
export async function createApp(): Promise<NestExpressApplication> {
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

  // requestId + 指标必须注册在 bodyParser **之前**（2026-10-27 审计补口）。
  // Express 的中间件按注册顺序执行，而 bodyParser 自己会抛 413（超过 2MB）与 400
  // （JSON 语法错）——这两类失败发生在解析阶段，注册在它之后就拿不到：
  // 实测（修复前）3MB 请求返回 413 时，响应无 X-Request-Id、指标里也没有该请求。
  // 用户报障时给的正是这些"提交没成功"的场景，链路必须在解析阶段就已经建立。
  const httpAdapter = app.getHttpAdapter().getInstance();
  // requestId：贯穿日志并写入响应头 X-Request-Id（见需求文档 api.md 请求追踪）
  httpAdapter.use(requestIdMiddleware);

  // HTTP 指标（2026-10-27 审计修复：从 Interceptor 移到中间件层）。
  // 必须在 Guard/过滤器**之外**：401/403 由守卫抛出、404 没有 handler，
  // 拦截器层根本收不到这些流量；而异常路径上拦截器读到的 res.statusCode 还是 200
  // （实测：拦截器 error 回调先于全局过滤器执行）→ 5xx 指标恒为 0、告警是死规则。
  // 放在 requestId 之后：慢请求日志要带 rid。
  httpAdapter.use(httpMetricsMiddleware);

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

  // nginx 反代时信任一跳代理头，req.ip 还原为真实客户端（dev 直连不受影响）
  if (config.get<boolean>('trustProxy')) {
    httpAdapter.set('trust proxy', 1);
  }

  return app;
}
