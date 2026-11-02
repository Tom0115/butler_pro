import { logger } from './index.js';

// 进程级致命错误兜底：只记录不吞——写完结构化日志立即 exit，继续跑等于带未知状态处理业务，比崩掉更危险

export type FatalKind = 'uncaughtException' | 'unhandledRejection';

// 把任意 reason 归一成 Error：unhandledRejection 的 reason 可能只是字符串/数字，不归一就丢栈与名称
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
