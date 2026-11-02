// 登录失败限流：同 IP 窗口内失败 MAX_FAILS 次后拒绝；存储可替换（默认 DB），计数走原子 increment 防丢计数，过期行惰性+定期清理

export interface RateLimitRecord {
  count: number;
  windowStart: number;
}

export interface RateLimitStore {
  // 读取某 key 的当前记录（不创建）
  get(key: string): Promise<RateLimitRecord | undefined>;
  set(key: string, rec: RateLimitRecord): Promise<void>;
  // 原子地「窗口过期则重置为 1，否则 count+1」，返回更新后的记录
  increment(key: string, now: number, windowMs: number): Promise<RateLimitRecord>;
  // 删除某 key（登录成功时清零）
  delete(key: string): Promise<void>;
  // 删除窗口已过期的行（定期清理，返回删除行数）
  deleteExpired(before: number): Promise<number>;
  // 返回当前条目数（测试与运维观测用）
  size(): Promise<number>;
}

export interface RateLimitOptions {
  // 窗口内允许的最大失败次数
  maxFails: number;
  windowMs: number;
  // 条目数硬上限（仅内存实现使用；DB 实现不需要）
  maxEntries?: number;
  // 可插拔存储；生产必须传 DbRateLimitStore，缺省内存实现仅供单测
  store?: RateLimitStore;
}

// 内存实现：仅用于单测与本地快速验证；生产不要用（重启清零、多实例不共享）
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly map = new Map<string, RateLimitRecord>();

  constructor(private readonly maxEntries = 10_000) {}

  async get(key: string) {
    return this.map.get(key);
  }

  async set(key: string, rec: RateLimitRecord) {
    // 删后插：保证 Map 插入序与 windowStart 序一致，淘汰时先撞最早的
    this.map.delete(key);
    this.map.set(key, rec);
    this.enforceCap();
  }

  async increment(key: string, now: number, windowMs: number): Promise<RateLimitRecord> {
    const rec = this.map.get(key);
    const next =
      !rec || now - rec.windowStart > windowMs
        ? { count: 1, windowStart: now }
        : { count: rec.count + 1, windowStart: rec.windowStart };
    await this.set(key, next);
    return next;
  }

  async delete(key: string) {
    this.map.delete(key);
  }

  async deleteExpired(before: number): Promise<number> {
    let n = 0;
    for (const [k, v] of this.map) {
      if (v.windowStart < before) {
        this.map.delete(k);
        n++;
      }
    }
    return n;
  }

  async size() {
    return this.map.size;
  }

  // 硬上限：超一条就淘汰一条（Map 首项 = 最早插入 = 最早窗口）
  private enforceCap() {
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
}

export class LoginRateLimiter {
  private readonly maxFails: number;
  private readonly windowMs: number;
  private readonly store: RateLimitStore;

  constructor(opts: RateLimitOptions) {
    this.maxFails = opts.maxFails;
    this.windowMs = opts.windowMs;
    this.store = opts.store ?? new MemoryRateLimitStore(opts.maxEntries ?? 10_000);
  }

  // 是否已被限流（惰性过期：读到过期记录即清除）
  async isLimited(key: string, now = Date.now()): Promise<boolean> {
    const rec = await this.store.get(key);
    if (!rec) return false;
    if (now - rec.windowStart > this.windowMs) {
      await this.store.delete(key);
      return false;
    }
    return rec.count >= this.maxFails;
  }

  // 记一次失败：走 store 的原子 increment（DB 是单条 upsert），避免读-改-写并发丢计数
  async recordFailure(key: string, now = Date.now()): Promise<void> {
    await this.store.increment(key, now, this.windowMs);
  }

  // 登录成功：清零该 key 的失败计数
  async reset(key: string): Promise<void> {
    await this.store.delete(key);
  }

  // 清理过期窗口（定期调用，防表无限增长）；返回清理行数
  async cleanupExpired(now = Date.now()): Promise<number> {
    return this.store.deleteExpired(now - this.windowMs);
  }

  // 条目数（测试/观测）
  async size(): Promise<number> {
    return this.store.size();
  }
}
