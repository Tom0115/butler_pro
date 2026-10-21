/**
 * 登录失败限流器（2026-10-21 审计加固）。
 *
 * 语义：同一 IP 在滑动窗口内失败 MAX_FAILS 次后拒绝登录，直到窗口过期。
 *
 * 为什么做成独立模块 + 接口：
 * 原实现直接写在 AuthService 里的一个 `private Map`，有两个生产级隐患——
 * ① `sweepStaleEntries` 只在"超阈值"时清理过期项，若攻击者用海量不同 IP 填充，
 *    Map 内可能全是窗口内的活条目，清理不删任何东西 → **内存无硬上限**（可被打爆）；
 * ② 状态在进程内存里，重启即清零、多实例不共享——注释却承诺"15 分钟 10 次"。
 *
 * 本实现：①硬上限（超限按最早窗口强制淘汰，永不无界增长）；②存储抽成
 * `RateLimitStore` 接口，单实例用内存，将来水平扩容换 Redis 实现即可、
 * AuthService 零改动。**注意：当前内存实现仍是单实例语义**，多实例部署必须换实现，
 * 这一点在 deployment.md 里写明了。
 */

export interface RateLimitStore {
  /** 读取某 key 的当前记录（不创建） */
  get(key: string): { count: number; windowStart: number } | undefined;
  /** 写入/更新某 key 的记录 */
  set(key: string, rec: { count: number; windowStart: number }): void;
  /** 删除某 key（登录成功时清零） */
  delete(key: string): void;
  /** 返回当前条目数（测试与运维观测用） */
  size(): number;
}

export interface RateLimitOptions {
  /** 窗口内允许的最大失败次数 */
  maxFails: number;
  /** 窗口长度（毫秒） */
  windowMs: number;
  /** 条目数硬上限：超过即按 windowStart 最早的强制淘汰（防内存无界增长） */
  maxEntries: number;
  /** 可插拔存储；缺省单实例内存实现 */
  store?: RateLimitStore;
}

/** 单实例内存存储：Map 插入序即时间序，淘汰时从最早开始 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly map = new Map<string, { count: number; windowStart: number }>();

  constructor(private readonly maxEntries: number) {}

  get(key: string) {
    return this.map.get(key);
  }

  set(key: string, rec: { count: number; windowStart: number }) {
    // 删后插：保证 Map 的插入序与 windowStart 序一致，淘汰时先撞最早的
    this.map.delete(key);
    this.map.set(key, rec);
    this.enforceCap();
  }

  delete(key: string) {
    this.map.delete(key);
  }

  size() {
    return this.map.size;
  }

  /** 硬上限：超一条就淘汰一条（Map 首项 = 最早插入 = 最早窗口） */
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
    this.store = opts.store ?? new MemoryRateLimitStore(opts.maxEntries);
  }

  /** 是否已被限流（惰性过期：读到过期记录即清除） */
  isLimited(key: string, now = Date.now()): boolean {
    const rec = this.store.get(key);
    if (!rec) return false;
    if (now - rec.windowStart > this.windowMs) {
      this.store.delete(key);
      return false;
    }
    return rec.count >= this.maxFails;
  }

  /** 记一次失败（窗口过期则重开窗口） */
  recordFailure(key: string, now = Date.now()): void {
    const rec = this.store.get(key);
    if (!rec || now - rec.windowStart > this.windowMs) {
      this.store.set(key, { count: 1, windowStart: now });
      return;
    }
    this.store.set(key, { count: rec.count + 1, windowStart: rec.windowStart });
  }

  /** 登录成功：清零该 key 的失败计数 */
  reset(key: string): void {
    this.store.delete(key);
  }

  /** 条目数（测试/观测） */
  size(): number {
    return this.store.size();
  }
}
