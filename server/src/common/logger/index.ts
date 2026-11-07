import { getRequestId } from './request-context.js';
import { formatDateTime } from '../utils/date.js';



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
  stackOrCtx?: string | Error | LogContext,
  maybeCtx?: LogContext,
): void {

  let ctx: LogContext | undefined;
  let err: LogLine['err'];
  if (stackOrCtx instanceof Error) {
    err = { name: stackOrCtx.name, message: stackOrCtx.message, stack: stackOrCtx.stack };
    ctx = maybeCtx;
  } else if (typeof stackOrCtx === 'string' && stackOrCtx.trim() !== '') {

    const firstLine = stackOrCtx.split('\n')[0]?.trim();
    err = { name: 'Error', message: firstLine || msg, stack: stackOrCtx };
    ctx = maybeCtx;
  } else if (stackOrCtx && typeof stackOrCtx === 'object') {
    ctx = stackOrCtx;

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


export function formatLogLine(line: LogLine): string {
  return serialize(line);
}

export type { LogLine };
