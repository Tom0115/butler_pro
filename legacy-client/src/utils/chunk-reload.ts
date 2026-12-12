/**
 * 发版白屏防线（2026-10-23，P1）的纯逻辑部分。
 *
 * 场景：单页应用的标签页长开，期间服务端发新版 → 旧 index.html 引用过的懒加载
 * chunk 文件名已被新构建换掉/清走 → 点菜单触发 dynamic import 得到 404 →
 * 导航中止，页面既不报错也不动（用户看到「点了没反应」或整页白屏）。
 *
 * 处置：识别出「模块加载失败」就整页重载一次——拿到新 index.html 即可自愈。
 * 关键是**最多重载一次**：重载后仍失败（网关半死 / HTML 被中间层缓存）再刷就是
 * 死循环。因此用 sessionStorage 记一个时间戳闸门，窗口内的再次失败改为让用户手动刷。
 */

/** 闸门用的存储面（只依赖这两个方法，便于 node 原生单测注入假实现） */
export interface TicketStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const CHUNK_RELOAD_KEY = 'butler-chunk-reload-at';

/** 闸门窗口：上次自动重载后这么久内的再次失败不再自动刷（改走手动刷新提示） */
export const CHUNK_RELOAD_WINDOW_MS = 15_000;

/** 各浏览器对「动态 import 失败」的措辞（Chrome / Firefox / Safari + Vite 的 CSS 预载） */
const CHUNK_ERROR_PATTERNS: readonly string[] = [
  'failed to fetch dynamically imported module',
  'error loading dynamically imported module',
  'importing a module script failed',
  'dynamically imported module',
  'unable to preload css',
];

/** 该错误是否属于「chunk 拿不到」（发版/资源 404），而不是业务代码抛错 */
export function isChunkLoadError(err: unknown): boolean {
  if (err == null) return false;
  let text: string;
  if (typeof err === 'string') {
    text = err;
  } else if (err instanceof Error) {
    text = `${err.name} ${err.message}`;
  } else {
    const message = (err as { message?: unknown }).message;
    text = typeof message === 'string' ? message : '';
  }
  const lower = text.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((p) => lower.includes(p));
}

/**
 * 取一张「本次允许自动重载」的票：允许则同时写下时间戳，拒绝则说明刚刷过。
 * 存储不可用（隐私模式）/记录损坏/时钟回拨一律**放行**——宁可多刷一次，
 * 也不要因为读不到闸门而把用户困在打不开的页面上。
 */
export function takeReloadTicket(
  storage: TicketStorage,
  now: number = Date.now(),
  windowMs: number = CHUNK_RELOAD_WINDOW_MS,
): boolean {
  let raw: string | null;
  try {
    raw = storage.getItem(CHUNK_RELOAD_KEY);
  } catch {
    return true;
  }
  // 严格按「纯数字」解析：Number('') === 0 会把空串当成「1970 年刷过」，
  // 若这里不挡，损坏的记录会被误判成窗口内（坑 55 同族：空串进数值比较）。
  const prev = raw !== null && /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  const delta = now - prev;
  if (Number.isFinite(prev) && delta >= 0 && delta < windowMs) return false;

  try {
    storage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // 写不进去不影响本次重载；下次仍会放行
  }
  return true;
}
