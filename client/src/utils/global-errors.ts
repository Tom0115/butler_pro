import { isChunkLoadError, takeReloadTicket, type TicketStorage } from './chunk-reload';

/**
 * 全局错误兜底（2026-10-23，P1）。
 *
 * 装之前只有三层防线：axios 拦截器（业务/网络错）、`AppErrorBoundary`（渲染期错误）、
 * 各页 catch。剩下三处静默失败没有归属：
 *   ① 懒加载 chunk 拿不到（发版后旧页面点菜单 404）→ 点了没反应/白屏；
 *   ② 组件外的运行时异常（事件处理器、watch、setup 顶层）→ 控制台有报错、界面无反馈；
 *   ③ 未处理的 Promise 拒绝（忘了 catch 的 async 回调）→ 同上。
 *
 * 这里的取舍：
 * - **chunk 失败不弹错**，直接整页重载一次（用户视角是「自己好了」）；重载过就只
 *   提示手动刷新，避免与网关故障形成刷新死循环（闸门见 utils/chunk-reload.ts）。
 * - **运行时异常给出结构化日志 + 一句人话**，但同一句 3 秒内只弹一次；请求类错误
 *   已被拦截器提示过（`RequestError.handled === true`），这里必须跳过，
 *   否则每次 4xx/5xx 都会双弹。
 */

/** 通用异常文案（不含技术细节：用户看不懂堆栈，细节进 console） */
export const GENERIC_ERROR_TEXT = '页面出现异常，请重试；若反复出现请联系管理员';

/** chunk 失败且刚重载过时的文案（此时不再自动刷新） */
export const STALE_ASSET_TEXT = '检测到新版本，页面资源已更新，请手动刷新（Ctrl+F5）后继续';

/** 同一句文案的去重窗口——渲染循环里抛同一个错时，别刷屏 */
export const DUPLICATE_WINDOW_MS = 3000;

/**
 * 传输层已提示过的错误标记（`RequestError.handled`）。
 * 用鸭子判定而不 import `RequestError`：utils 不该反向依赖 api 层（会牵出 axios 与
 * store 的初始化顺序），标记位是两边唯一需要共享的事实。
 */
function isAlreadyNotified(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { handled?: unknown }).handled === true;
}

export interface ErrorGuardOptions {
  /** 弹一句提示（生产传 toastError） */
  notify: (text: string) => void;
  /** 闸门存储（生产传 window.sessionStorage；隐私模式下会抛，内部已兜住） */
  storage: TicketStorage;
  /** 整页重载（生产传 () => window.location.reload()；测试注入假实现） */
  reload: () => void;
  now?: () => number;
  /** 结构化落日志（生产传 console.error） */
  log?: (err: unknown) => void;
}

export interface ErrorGuard {
  /** 资源加载失败：整页重载一次（含防死循环闸门） */
  handleChunkError(err: unknown): void;
  /** 运行时异常：跳过去重与已提示类，兜底弹一句 */
  reportUnexpected(err: unknown, source: string): void;
}

export function createErrorGuard(options: ErrorGuardOptions): ErrorGuard {
  const now = options.now ?? (() => Date.now());
  const log = options.log ?? ((err: unknown) => console.error(err));
  const lastTextAt = new Map<string, number>();

  function notifyOnce(text: string) {
    const at = now();
    const prev = lastTextAt.get(text);
    // 负 delta（时钟回拨）按未弹过处理，宁可多弹一次也别永久静音
    if (prev !== undefined && at - prev >= 0 && at - prev < DUPLICATE_WINDOW_MS) return;
    lastTextAt.set(text, at);
    options.notify(text);
  }

  function handleChunkError(err: unknown) {
    log(err);
    // 闸门拒绝 = 刚刚才刷过：再刷就是死循环（网关半死 / HTML 被缓存层咬住）
    if (takeReloadTicket(options.storage, now())) {
      options.reload();
      return;
    }
    notifyOnce(STALE_ASSET_TEXT);
  }

  function reportUnexpected(err: unknown, source: string) {
    if (isAlreadyNotified(err)) return;
    // chunk 失败从 onError / unhandledrejection 漏进来时走重载路径，别当通用错弹
    if (isChunkLoadError(err)) {
      handleChunkError(err);
      return;
    }
    log({ source, error: err });
    notifyOnce(GENERIC_ERROR_TEXT);
  }

  return { handleChunkError, reportUnexpected };
}
