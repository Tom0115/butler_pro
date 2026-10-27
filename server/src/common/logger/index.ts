import { getRequestId } from './request-context.js';
import { formatDateTime } from '../utils/date.js';

/**
 * 统一业务日志（backend.md）：业务代码禁止散用 console。
 *
 * **2026-10-22 改结构化（JSON Lines）**：原来是 `[time] [LEVEL] [rid:xxx] msg` 文本，
 * 只能人眼看、没法机器查——`docker logs | grep` 是唯一手段，且字段靠正则抠。
 * 日志集中（Loki/ELK）要求**每行一个 JSON 对象**，字段可索引，才能做到
 * 「查某 requestId 的全链路」「按 level 聚合」「按 route 统计错误」。
 *
 * 输出格式（每行一个 JSON，便于 promtail/filebeat 直接抓）：
 *   {"ts":"2026-10-22 20:00:00","level":"error","msg":"...","rid":"abc123",
 *    "ctx":{"route":"/api/sale/create","status":500,"durationMs":1234},"err":{...}}
 *
 * 兼容：调用方式不变（info/warn/error，第二个参数仍是 stack），额外支持第三个
 * 参数 `ctx` 放结构化字段。**不引 pino/winston**——v1 版本策略不主动加依赖，
 * 而且这里只需要"把对象 JSON.stringify 出来"，用库反而是负担。
 *
 * 注意：stdout 仍是唯一出口（容器日志驱动负责收集），不写文件——写文件会在
 * 容器里丢失、且要自己做轮转（compose 已配 json-file 10m×3）。
 */

export type LogLevel = 'info' | 'warn' | 'error';

// 结构化上下文：**约定**只放可索引的标量（route/status/durationMs 这类），
// 嵌套对象虽然能 JSON 序列化但不利于检索。
// 唯一例外是 `err`：Error 实例会被 emit 抽成顶层 err 字段（name/message/stack），
// 便于按 err.name 聚合——这正是 500 路径与连接池错误最常见的形状。
// 因此值的类型必须放宽到 unknown（否则 `{ err }` 这种传法编译不过）。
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
  // 兼容三种调用形态：
  // - 旧签名 error(msg, stackString)
  // - 新签名 warn/error(msg, ctx)，ctx 里的 err 字段（Error 实例）会被抽成结构化 err
  // - 便捷签名 error(msg, errObject)（2026-10-27 补：进程级致命错误/池错误的常见形态）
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
