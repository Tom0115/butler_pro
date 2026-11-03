/**
 * 幂等键（前端侧，2026-10-21 审计加固；2026-11-03 改落 sessionStorage）。
 *
 * 语义：**一次"提交意图" = 一个幂等键**。用户在表单上点一次"保存"，从这一刻到
 * 该次提交成功（或明确失败）之间，所有网络重试都沿用同一个键——服务端据此保证
 * 只建一张单。
 *
 * 为什么不能每次请求都生成新键：那样重试就变成了"新的一次提交"，幂等形同虚设。
 * 也不能把键写在组件初始化时：那样同一表单的第二次开单会撞上第一次的响应。
 *
 * 为什么要落 sessionStorage（2026-11-03）：键原先只活在组件变量里，一次刷新/误关
 * 页签就换新键——恰恰是"响应丢了不知道成没成"最需要幂等的时候，键没了。落到
 * sessionStorage 后，刷新回来再点保存仍是同一次提交意图：服务端要么回放结果，
 * 要么明确告诉用户"上一次可能已成功，先去看列表"，不会静默再建一条。
 *
 * 用法：
 *   const intent = newSubmitIntent('product-create'); // 点保存时创建（带作用域名）
 *   await api.create(body, intent.key);               // 每次重试传同一个
 *   intent.done();                                    // 成功后作废（下一次提交会拿新键）
 */
export interface SubmitIntent {
  /** 幂等键（UUID），重试时沿用 */
  readonly key: string;
  /** 提交成功/明确失败后作废本次意图 */
  done(): void;
}

const STORAGE_PREFIX = 'butler:submit-intent:';
// 意图保鲜期：超过这个时间认为用户早已离开现场，旧键重新启用只会把新提交挡成"内容变了"
const INTENT_TTL_MS = 30 * 60 * 1000;

/** 生成 UUID（优先 crypto.randomUUID，非安全上下文降级到 v4 手写实现） */
function uuid(): string {
  const g = globalThis.crypto;
  if (g && typeof g.randomUUID === 'function') return g.randomUUID();
  // 降级：非 HTTPS/localhost 时 randomUUID 不可用（浏览器安全上下文限制）
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// sessionStorage 在隐私模式/配额满时会抛，读写一律兜住：拿不到就退化成「只在内存里一个键」
function readIntent(scope: string): string | null {
  try {
    const raw = globalThis.sessionStorage?.getItem(STORAGE_PREFIX + scope);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { key?: unknown; at?: unknown };
    if (typeof parsed.key !== 'string' || typeof parsed.at !== 'number') return null;
    if (Date.now() - parsed.at > INTENT_TTL_MS) {
      clearIntent(scope);
      return null;
    }
    return parsed.key;
  } catch {
    return null;
  }
}

function writeIntent(scope: string, key: string): void {
  try {
    globalThis.sessionStorage?.setItem(
      STORAGE_PREFIX + scope,
      JSON.stringify({ key, at: Date.now() }),
    );
  } catch {
    // 存不下不影响本次提交：键仍在调用方手里
  }
}

function clearIntent(scope: string): void {
  try {
    globalThis.sessionStorage?.removeItem(STORAGE_PREFIX + scope);
  } catch {
    // 同上
  }
}

/**
 * 创建一个新的提交意图（每次用户点"保存"调用一次）。
 * 传 scope 时跨刷新复用：同一表单未完成的提交意图会带着同一个键回来。
 *
 * 保鲜期只在**新建意图**时打点，重试不再刷新（2026-11-03 审计）：此前每次点保存都 writeIntent，
 * 30 分钟窗口永远从"最后一次点"重新计时——用户被一把不可用的旧键无限期钉住（尤其服务端已判
 * content-changed/unreplayable 时，见 use-product-form 的换键分支）。
 */
export function newSubmitIntent(scope?: string): SubmitIntent {
  if (!scope) {
    return {
      key: uuid(),
      done() {
        /* 键不回收复用：下次提交由 newSubmitIntent 生成新键 */
      },
    };
  }
  const existing = readIntent(scope);
  const key = existing ?? uuid();
  if (existing == null) writeIntent(scope, key);
  return {
    key,
    done() {
      clearIntent(scope);
    },
  };
}

/** 幂等键请求头名（与后端 idempotency.decorator.ts 的 IDEMPOTENCY_HEADER 一致） */
export const IDEMPOTENCY_HEADER = 'x-idempotency-key';
