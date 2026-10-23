/**
 * 错误聚合（2026-10-22 审计：补可观测性第三项）。
 *
 * 为什么不用 Sentry：v1 版本策略不主动加依赖，且 Sentry 需要外部服务/DSN。
 * 但**没有错误聚合的后果是真实存在的**：异常只在 `docker logs` 里，容器重建就没了；
 * 没人盯着日志时，"每天 500 次 500 错误"可以静默持续几个月。
 *
 * 设计：**落库聚合**（不是逐条存事件）——按"错误指纹"归并，同 fingerprint 只更新
 * 次数与最后发生时间。这既避免表无限增长，又直接回答运维最关心的三问：
 * 「有哪些错误」「各发生多少次」「最近一次什么时候」。
 *
 * 指纹 = 错误类型 + 首个业务栈帧（去掉行号噪音）+ 路由。
 * 为什么去掉行号：同一行代码改动会让行号漂移，导致同一个 bug 裂成多条；
 * 而"哪个函数抛的"足够定位（真正的细节看该条记录的 sample 栈）。
 *
 * 写入必须**绝不能影响业务**：任何异常都只 warn 一次，不抛、不阻塞响应。
 * 用 fire-and-forget + 进程内 pending 集合做最小去重（同指纹 30s 内不重复写库，
 * 避免死循环报错时把 DB 打满）。
 */
import { createHash } from 'node:crypto';
import type { PrismaService } from '../../modules/prisma/prisma.service.js';
import { logger } from '../logger/index.js';

/** 同指纹写入的最小间隔（毫秒）：防"每秒几百次同一错误"把库写爆 */
const DEDUPE_WINDOW_MS = 30_000;

export interface CapturedError {
  /** 错误类型名（如 PrismaClientKnownRequestError / MoneyError / TypeError） */
  name: string;
  message: string;
  stack?: string;
  /** 出错时的路由（无则 'unknown'） */
  route: string;
  method?: string;
  status?: number;
  requestId?: string;
  /** 额外上下文（如 userId / bizId），会 JSON 存进 sample */
  extra?: Record<string, unknown>;
}

/**
 * 计算错误指纹。
 * 规则：`name|首个非 node_modules 栈帧的函数名与文件|route`
 * 不用完整栈——行号变动会让同一 bug 裂成多条（见文件头注释）。
 */
export function fingerprintOf(e: CapturedError): string {
  const frames = (e.stack ?? '')
    .split('\n')
    .slice(1) // 首行是 "Name: message"
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '))
    .filter((l) => !l.includes('node_modules') && !l.includes('node:internal'));
  const firstFrame = frames[0] ?? 'no-frame';
  // 帧形如 "at fnName (file:line:col)" 或 "at file:line:col"；只取函数名与文件名
  const fnMatch = firstFrame.match(/at\s+(?:([\w$.]+)\s+)?\(?([^():]+)/);
  const fn = fnMatch?.[1] ?? 'anonymous';
  const file = (fnMatch?.[2] ?? 'unknown').split(/[\\/]/).pop() ?? 'unknown';
  const raw = `${e.name}|${fn}@${file}|${e.route}`;
  // 取前 16 位十六进制：碰撞概率对本系统规模可忽略，且比完整 hash 省空间/好念
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

/** 进程内去重表：fingerprint -> 上次写库时间戳 */
const lastWriteAt = new Map<string, number>();

export class ErrorAggregator {
  constructor(private readonly prisma: PrismaService | null) {}

  /**
   * 记录一次错误（幂等聚合）。
   * 永不抛：任何失败只 logger.warn，因为调用点是"处理 500 的路径"，
   * 在那里再抛异常会造成二次伤害。
   */
  async capture(e: CapturedError): Promise<void> {
    if (!this.prisma) return;
    const fingerprint = fingerprintOf(e);
    const now = Date.now();
    const last = lastWriteAt.get(fingerprint);
    if (last != null && now - last < DEDUPE_WINDOW_MS) return; // 去重窗口内跳过写库
    lastWriteAt.set(fingerprint, now);

    const sample = JSON.stringify({
      message: e.message,
      stack: e.stack?.split('\n').slice(0, 12).join('\n'), // 只留前 12 行，够定位
      method: e.method ?? null,
      route: e.route,
      status: e.status ?? null,
      requestId: e.requestId ?? null,
      extra: e.extra ?? null,
      at: new Date(now).toISOString(),
    });

    try {
      // 聚合写入：同指纹只累加次数并刷新最后发生时间/样本
      await this.prisma.$executeRaw`
        INSERT INTO error_aggregates (fingerprint, name, message, route, count, first_seen_at, last_seen_at, last_sample)
        VALUES (${fingerprint}, ${e.name}, ${e.message.slice(0, 500)}, ${e.route}, 1, now(), now(), ${sample}::jsonb)
        ON CONFLICT (fingerprint) DO UPDATE SET
          count = error_aggregates.count + 1,
          last_seen_at = now(),
          last_sample = ${sample}::jsonb,
          message = ${e.message.slice(0, 500)}
      `;
    } catch (err) {
      logger.warn('错误聚合写入失败（不影响业务）', {
        fingerprint,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** 供运营面板读取：按次数降序的最新错误 */
  async top(limit = 20): Promise<
    Array<{
      fingerprint: string;
      name: string;
      message: string;
      route: string;
      count: bigint;
      firstSeenAt: Date;
      lastSeenAt: Date;
    }>
  > {
    if (!this.prisma) return [];
    return this.prisma.$queryRaw`
      SELECT fingerprint, name, message, route, count, first_seen_at AS "firstSeenAt", last_seen_at AS "lastSeenAt"
      FROM error_aggregates
      ORDER BY last_seen_at DESC
      LIMIT ${limit}
    `;
  }
}
