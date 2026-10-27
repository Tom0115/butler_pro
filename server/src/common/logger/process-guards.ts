import { logger } from './index.js';

// 进程级致命错误兜底（2026-10-27 审计补口）。
//
// 为什么需要它：此前整仓没有任何 process.on('uncaughtException'/'unhandledRejection')，
// 一切靠 Node 默认行为——默认确实会以非零码退出（容器 restart 策略能兜住重启），
// 但日志里只有 V8 原始栈：没有 requestId、没有结构化字段、也没法按指纹聚合
// （`POST /api/metrics/errors` 收不到这类错误）。典型场景是 DB 重启导致空闲连接报错、
// 某处遗漏 await 的 Promise 拒绝——都是"上线后必会遇到、但看见日志也不知道从哪查"的形态。
//
// **只记录，不吞**：注册 uncaughtException 监听器会让 Node 停止自动退出，所以必须自己
// exit。捕获后继续跑 = 进程带着未知状态处理业务，比崩掉更危险（迟到 10 分钟的脏数据
// 比一次重启难查得多）。先写日志再退：容器里是 stderr 上一次 write，紧接着 exit 丢日志
// 的概率极低；而"多活一个 tick 再退"会重新引入继续处理请求的窗口。

export type FatalKind = 'uncaughtException' | 'unhandledRejection';

// 把任意 reason 归一成 Error：unhandledRejection 的 reason 可能只是字符串/数字，
// 不归一的话 logger 会把它序列化成 `err: "xxx"`，丢失结构（栈/名称）且类型不齐。
export function toError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  if (typeof reason === 'string') return new Error(reason);
  try {
    return new Error(`非 Error 类型的拒绝原因：${JSON.stringify(reason)}`);
  } catch {
    return new Error(`非 Error 类型的拒绝原因（无法序列化）：${String(reason)}`);
  }
}

const MESSAGES: Record<FatalKind, string> = {
  uncaughtException: '进程级未捕获异常（即将退出）',
  unhandledRejection: '未处理的 Promise 拒绝（即将退出）',
};

// 纯函数形式的处理器，便于单测（不必真的崩掉测试进程）。
export function handleFatal(kind: FatalKind, reason: unknown, exit: (code: number) => void): void {
  logger.error(MESSAGES[kind], { err: toError(reason) });
  exit(1);
}

// 安装进程级兜底。默认作用于当前 process；测试可注入假 process 验证注册行为。
export interface GuardHost {
  on(event: FatalKind, listener: (reason: unknown) => void): unknown;
  exit(code: number): void;
}

export function installProcessGuards(host: GuardHost = process): void {
  const exit = (code: number): void => host.exit(code);
  host.on('uncaughtException', (reason: unknown) => handleFatal('uncaughtException', reason, exit));
  host.on('unhandledRejection', (reason: unknown) => handleFatal('unhandledRejection', reason, exit));
}
