import { ConfigService } from '@nestjs/config';
import { createApp } from './create-app.js';
import { logger } from './common/logger/index.js';
import { installProcessGuards } from './common/logger/process-guards.js';




installProcessGuards();

async function bootstrap(): Promise<void> {
  const app = await createApp();
  const config = app.get(ConfigService);
  const httpsEnabled = config.get<boolean>('httpsEnabled') ?? false;
  const port = config.get<number>('port') ?? 3000;
  await app.listen(port);
  logger.info(
    `server started at http://localhost:${port}/api（HTTPS 模式：${httpsEnabled ? '开' : '关'}）`,
  );
}


bootstrap().catch((err: unknown) => {
  logger.error('服务启动失败', { err });
  process.exit(1);
});
