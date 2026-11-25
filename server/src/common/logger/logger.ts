import { AsyncLocalStorage } from 'node:async_hooks';
import { formatDateTime } from '../utils/date.js';

interface RequestContext {
  requestId: string;
}

export const requestAls = new AsyncLocalStorage<RequestContext>();

export function getRequestId(): string | null {
  return requestAls.getStore()?.requestId ?? null;
}

export type LogLevel = 'info' | 'warn' | 'error';

export type LogContext = Record<string, unknown>;

interface LogLine {
  ts: string;
  level: LogLevel;
  msg: string;
  rid?: string;
  ctx?: LogContext;
  err?: { name: string; message: string; stack?: string };
}

function serialize(line: LogLine): string {
  try {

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
  errOrCtx?: Error | LogContext,
  maybeCtx?: LogContext,
): void {

  let ctx: LogContext | undefined;
  let err: LogLine['err'];
  if (errOrCtx instanceof Error) {
    err = { name: errOrCtx.name, message: errOrCtx.message, stack: errOrCtx.stack };
    ctx = maybeCtx;
  } else if (errOrCtx && typeof errOrCtx === 'object') {
    ctx = errOrCtx;

    const maybeErr = (errOrCtx as Record<string, unknown>).err;
    if (maybeErr instanceof Error) {
      err = { name: maybeErr.name, message: maybeErr.message, stack: maybeErr.stack };
      const rest: LogContext = { ...errOrCtx };
      delete (rest as Record<string, unknown>).err;
      ctx = rest;
    }
  }

  const line: LogLine = { ts: formatDateTime(new Date()), level, msg };
  const rid = getRequestId();
  if (rid) line.rid = rid;
  if (ctx) line.ctx = ctx;
  if (err) line.err = err;

  const out = serialize(line);

  if (level === 'error') console.error(out);
  else if (level === 'warn') console.warn(out);
  else console.log(out);
}

export const logger = {
  info: (msg: string, ctx?: LogContext) => emit('info', msg, ctx),
  warn: (msg: string, ctx?: LogContext) => emit('warn', msg, ctx),
  error: (msg: string, errOrCtx?: Error | LogContext) => emit('error', msg, errOrCtx),
};

export function formatLogLine(line: LogLine): string {
  return serialize(line);
}

export type { LogLine };
