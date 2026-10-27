import { ConfigService } from '@nestjs/config';
import { createApp } from './create-app.js';
import { logger } from './common/logger/index.js';
import { installProcessGuards } from './common/logger/process-guards.js';

// 进程入口：装配应用并监听端口。
//
// 装配细节全部在 create-app.ts（告警自检探针复用同一份，避免"探针测自己的副本"）。
// 本文件只保留"起服务"与进程级兜底两步，因此可以被探针安全 import 而不产生副作用。

// 进程级致命错误兜底（2026-10-27 审计补口，详见 process-guards.ts 的注释）。
// 放在 bootstrap 之前：启动期失败（端口占用、assertSessionTimezone 抛错）也走这条路。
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
