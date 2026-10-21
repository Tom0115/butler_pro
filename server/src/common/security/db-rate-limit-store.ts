import type { PrismaService } from '../../modules/prisma/prisma.service.js';
import type { RateLimitRecord, RateLimitStore } from './login-rate-limiter.js';

/**
 * 登录限流的数据库存储（2026-10-21 审计加固）。
 *
 * 为什么落库：内存实现的「15 分钟 10 次」承诺在两种常见情形下失效——
 * 进程重启清零（触发重启或赶上次部署即绕过）、多实例不共享（水平扩容后各算各的）。
 * 落库后两者都不成立：计数是共享的持久状态。
 *
 * 并发安全：`increment` 用**单条原子 SQL**（INSERT ... ON CONFLICT DO UPDATE +
 * 窗口过期判断写在 SQL 里），不是「读-改-写」。后者在并发下会丢计数：
 * 两个请求同时读到 count=3 各自写 4，实际应为 5——限流器丢计数等于放宽阈值。
 *
 * 表是可重建的运维态数据，允许 DELETE（不在只增表铁律范围内）。
 */
export class DbRateLimitStore implements RateLimitStore {
  constructor(private readonly prisma: PrismaService) {}

  async get(key: string): Promise<RateLimitRecord | undefined> {
    const row = await this.prisma.loginAttempt.findUnique({
      where: { key },
      select: { count: true, windowStart: true },
    });
    if (!row) return undefined;
    return { count: row.count, windowStart: row.windowStart.getTime() };
  }

  async set(key: string, rec: RateLimitRecord): Promise<void> {
    await this.prisma.loginAttempt.upsert({
      where: { key },
      create: { key, count: rec.count, windowStart: new Date(rec.windowStart) },
      update: { count: rec.count, windowStart: new Date(rec.windowStart) },
    });
  }

  /**
   * 原子增一：单条 SQL 内完成「窗口过期则重置为 1，否则 count+1」。
   *
   * `WHERE login_attempts.window_start < $cutoff` 是冲突分支的重置条件：
   * - 命中（窗口已过期）→ count = 1, window_start = now
   * - 未命中（仍在窗口内）→ count = count + 1, 保留原 window_start
   *
   * 全程由 PG 的行锁保证原子，不依赖应用层读改写。
   */
  async increment(key: string, now: number, windowMs: number): Promise<RateLimitRecord> {
    const nowDate = new Date(now);
    const cutoff = new Date(now - windowMs);
    const rows = await this.prisma.$queryRaw<
      Array<{ count: number; window_start: Date }>
    >`
      INSERT INTO login_attempts (key, count, window_start, updated_at)
      VALUES (${key}, 1, ${nowDate}, ${nowDate})
      ON CONFLICT (key) DO UPDATE SET
        count = CASE
          WHEN login_attempts.window_start < ${cutoff} THEN 1
          ELSE login_attempts.count + 1
        END,
        window_start = CASE
          WHEN login_attempts.window_start < ${cutoff} THEN ${nowDate}
          ELSE login_attempts.window_start
        END,
        updated_at = ${nowDate}
      RETURNING count, window_start
    `;
    const row = rows[0];
    return { count: row.count, windowStart: row.window_start.getTime() };
  }

  async delete(key: string): Promise<void> {
    // deleteMany：key 被并发清理掉时不抛 P2025（登录成功路径不该因清理竞态失败）
    await this.prisma.loginAttempt.deleteMany({ where: { key } });
  }

  async deleteExpired(before: number): Promise<number> {
    const r = await this.prisma.loginAttempt.deleteMany({
      where: { windowStart: { lt: new Date(before) } },
    });
    return r.count;
  }

  async size(): Promise<number> {
    return this.prisma.loginAttempt.count();
  }
}
