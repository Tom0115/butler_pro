import { getRequestId } from './request-context.js';
import { formatDateTime } from '../utils/date.js';

/**
 * 统一业务日志（backend.md）：自动带时间戳与 requestId，业务代码禁止散用 console。
 * 框架自身日志仍走 Nest 默认 Logger（无请求上下文，无需 rid）。
 */
function fmt(level: string, msg: string): string {
  const rid = getRequestId();
  return `[${formatDateTime(new Date())}] [${level}]${rid ? ` [rid:${rid}]` : ''} ${msg}`;
}

export const logger = {
  info: (msg: string) => console.log(fmt('INFO', msg)),
  warn: (msg: string) => console.warn(fmt('WARN', msg)),
  error: (msg: string, stack?: string) =>
    console.error(fmt('ERROR', msg), stack ?? ''),
};
