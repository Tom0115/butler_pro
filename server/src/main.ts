import { ConfigService } from '@nestjs/config';
import { createApp } from './create-app.js';
import { logger } from './common/logger/index.js';
import { installProcessGuards } from './common/logger/process-guards.js';

// 进程入口：装配（create-app.ts，探针复用同一份）并监听；本文件只做起服务与进程兜底，可被探针 import 无副作用

// 进程级致命错误兜底，放在 bootstrap 之前——启动期失败（端口占用、时区断言）也走这条路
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

// 启动失败必须显式落日志再退出（2026-10-27 审计修复）。
// 原先是裸 `void bootstrap()`——启动期失败只会得到一个 unhandled rejection：Node 24
// 默认以非零码退出（容器 restart 策略能兜住重启），但日志里只有 V8 原始栈，没有
// "哪个阶段失败"的上下文，运维只能靠猜。这里补一条结构化 error 后退出。
bootstrap().catch((err: unknown) => {
  logger.error('服务启动失败', { err });
  process.exit(1);
});
