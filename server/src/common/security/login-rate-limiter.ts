

export interface RateLimitRecord {
  count: number;
  windowStart: number;
}

export interface RateLimitStore {

  get(key: string): Promise<RateLimitRecord | undefined>;
  set(key: string, rec: RateLimitRecord): Promise<void>;

  increment(key: string, now: number, windowMs: number): Promise<RateLimitRecord>;

  delete(key: string): Promise<void>;

  deleteExpired(before: number): Promise<number>;

  size(): Promise<number>;
}

export interface RateLimitOptions {

  maxFails: number;
  windowMs: number;

  maxEntries?: number;

  store?: RateLimitStore;
}


export class MemoryRateLimitStore implements RateLimitStore {
  private readonly map = new Map<string, RateLimitRecord>();

  constructor(private readonly maxEntries = 10_000) {}

  async get(key: string) {
    return this.map.get(key);
  }

  async set(key: string, rec: RateLimitRecord) {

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


  async isLimited(key: string, now = Date.now()): Promise<boolean> {
    const rec = await this.store.get(key);
    if (!rec) return false;
    if (now - rec.windowStart > this.windowMs) {
      await this.store.delete(key);
      return false;
    }
    return rec.count >= this.maxFails;
  }


  async recordFailure(key: string, now = Date.now()): Promise<void> {
    await this.store.increment(key, now, this.windowMs);
  }


  async reset(key: string): Promise<void> {
    await this.store.delete(key);
  }


  async cleanupExpired(now = Date.now()): Promise<number> {
    return this.store.deleteExpired(now - this.windowMs);
  }


  async size(): Promise<number> {
    return this.store.size();
  }
}
