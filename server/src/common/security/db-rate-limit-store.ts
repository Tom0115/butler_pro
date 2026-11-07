import type { PrismaService } from '../../modules/prisma/prisma.service.js';
import type { RateLimitRecord, RateLimitStore } from './login-rate-limiter.js';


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
