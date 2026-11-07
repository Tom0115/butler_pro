import { logger } from './index.js';



export type FatalKind = 'uncaughtException' | 'unhandledRejection';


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


export function handleFatal(kind: FatalKind, reason: unknown, exit: (code: number) => void): void {
  logger.error(MESSAGES[kind], { err: toError(reason) });
  exit(1);
}


export interface GuardHost {
  on(event: FatalKind, listener: (reason: unknown) => void): unknown;
  exit(code: number): void;
}

export function installProcessGuards(host: GuardHost = process): void {
  const exit = (code: number): void => host.exit(code);
  host.on('uncaughtException', (reason: unknown) => handleFatal('uncaughtException', reason, exit));
  host.on('unhandledRejection', (reason: unknown) => handleFatal('unhandledRejection', reason, exit));
}
