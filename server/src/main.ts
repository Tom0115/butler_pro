import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { logger } from './common/logger/index.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'warn', 'error'],
  });

  app.setGlobalPrefix('api');
  // 不开 CORS（C1）：dev 走 Vite 代理、prod 走 nginx 反代均为同源
  app.enableShutdownHooks(); // 优雅停机（C2）：Docker stop 时收尾在途请求并断开数据库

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
