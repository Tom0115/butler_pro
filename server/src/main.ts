import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { PrismaService } from './modules/prisma/prisma.service.js';
import { logger } from './common/logger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'warn', 'error'],
  });

  // 启动自检（2026-10-21 审计）：会话时区必须是 UTC，否则拒绝启动。
  // 时区错位的表现是"数据整体错 8 小时但界面看不出来"，静默错误的代价远高于启动失败。
  await app.get(PrismaService).assertSessionTimezone();

  app.setGlobalPrefix('api');
  // 不开 CORS：dev 走 Vite 代理、prod 走 nginx 反代均为同源
  app.enableShutdownHooks(); // 优雅停机：Docker stop 时收尾在途请求并断开数据库

  // requestId：贯穿日志并写入响应头 X-Request-Id（见需求文档 api.md 请求追踪）
  const httpAdapter = app.getHttpAdapter().getInstance();
  httpAdapter.use(requestIdMiddleware);

  const config = app.get(ConfigService);
  // nginx 反代时信任一跳代理头，req.ip 还原为真实客户端（dev 直连不受影响）
  if (config.get<boolean>('trustProxy')) {
    httpAdapter.set('trust proxy', 1);
  }
  const port = config.get<number>('port') ?? 3000;
  await app.listen(port);
  logger.info(`server started at http://localhost:${port}/api`);
}

void bootstrap();
