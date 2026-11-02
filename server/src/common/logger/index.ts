import { getRequestId } from './request-context.js';
import { formatDateTime } from '../utils/date.js';

// 统一业务日志（禁 console）：每行一个 JSON，字段可被 Loki/ELK 索引；调用方式 info/warn/error(msg, stack?, ctx?) 不变，不引 pino/winston

export type LogLevel = 'info' | 'warn' | 'error';

// 结构化上下文只放可索引标量；err 例外：Error 抽成顶层 name/message/stack 便于按名聚合，故值类型放宽到 unknown
export type LogContext = Record<string, unknown>;

interface LogLine {
  ts: string;
  level: LogLevel;
  msg: string;
  rid?: string;
  ctx?: LogContext;
  err?: { name: string; message: string; stack?: string };
}

// 序列化一行 JSON；序列化失败时降级为纯文本，绝不因为日志把业务打挂
function serialize(line: LogLine): string {
  try {
    // 去掉 undefined 字段，避免 JSON 里出现 "ctx":{"a":null} 这类误导性空值
    const clean: Record<string, unknown> = { ts: line.ts, level: line.level, msg: line.msg };
    if (line.rid) clean.rid = line.rid;
    if (line.ctx) {
      const ctx: LogContext = {};
      for (const [k, v] of Object.entries(line.ctx)) if (v !== undefined) ctx[k] = v;
      if (Object.keys(ctx).length > 0) clean.ctx = ctx;
    }
    if (line.err) clean.err = line.err;
    return JSON.stringify(clean);
  } catch {
    return JSON.stringify({ ts: line.ts, level: line.level, msg: String(line.msg) });
  }
}

function emit(
  level: LogLevel,
  msg: string,
  stackOrCtx?: string | Error | LogContext,
  maybeCtx?: LogContext,
): void {
  // 兼容三种调用：error(msg, stack)、warn/error(msg, ctx)（ctx.err 抽成结构化 err）、error(msg, errObject)
  let ctx: LogContext | undefined;
  let err: LogLine['err'];
  if (stackOrCtx instanceof Error) {
    err = { name: stackOrCtx.name, message: stackOrCtx.message, stack: stackOrCtx.stack };
    ctx = maybeCtx;
  } else if (typeof stackOrCtx === 'string' && stackOrCtx.trim() !== '') {
    // 旧用法传的是 stack 字符串：解析首行作 message，整体进 err.stack
    const firstLine = stackOrCtx.split('\n')[0]?.trim();
    err = { name: 'Error', message: firstLine || msg, stack: stackOrCtx };
    ctx = maybeCtx;
  } else if (stackOrCtx && typeof stackOrCtx === 'object') {
    ctx = stackOrCtx;
    // ctx 里若带 error 对象，单独抽出来结构化（便于按 err.name 聚合）
    const maybeErr = (stackOrCtx as Record<string, unknown>).err;
    if (maybeErr instanceof Error) {
      err = { name: maybeErr.name, message: maybeErr.message, stack: maybeErr.stack };
      const rest: LogContext = { ...stackOrCtx };
      delete (rest as Record<string, unknown>).err;
      ctx = rest;
    }
  }

  const line: LogLine = { ts: formatDateTime(new Date()), level, msg };
  const rid = getRequestId();
  if (rid) line.rid = rid;
  if (ctx && Object.keys(ctx).length > 0) line.ctx = ctx;
  if (err) line.err = err;

  const out = serialize(line);
  // 按级别选流：error/warn 走 stderr（容器与多数采集器会分开标记），info 走 stdout
  if (level === 'error') console.error(out);
  else if (level === 'warn') console.warn(out);
  else console.log(out);
}

export const logger = {
  info: (msg: string, ctx?: LogContext) => emit('info', msg, ctx),
  warn: (msg: string, ctx?: LogContext | string) => emit('warn', msg, ctx),
  error: (msg: string, stackOrCtx?: string | Error | LogContext) =>
    emit('error', msg, stackOrCtx),
};

// 便于单测：把对象序列化成日志行（不写 stdout）
export function formatLogLine(line: LogLine): string {
  return serialize(line);
}

export type { LogLine };
