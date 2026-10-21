/**
 * 幂等键（前端侧，2026-10-21 审计加固）。
 *
 * 语义：**一次"提交意图" = 一个幂等键**。用户在表单上点一次"保存"，从这一刻到
 * 该次提交成功（或明确失败）之间，所有网络重试都沿用同一个键——服务端据此保证
 * 只建一张单。
 *
 * 为什么不能每次请求都生成新键：那样重试就变成了"新的一次提交"，幂等形同虚设。
 * 也不能把键写在组件初始化时：那样同一表单的第二次开单会撞上第一次的响应。
 *
 * 用法：
 *   const intent = newSubmitIntent();   // 点保存时创建
 *   await api.create(body, intent.key); // 每次重试传同一个
 *   intent.done();                      // 成功后作废（下一次提交会拿新键）
 */
export interface SubmitIntent {
  /** 幂等键（UUID），重试时沿用 */
  readonly key: string;
  /** 提交成功/明确失败后作废本次意图 */
  done(): void;
}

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

/** 创建一个新的提交意图（每次用户点"保存"调用一次） */
export function newSubmitIntent(): SubmitIntent {
  const key = uuid();
  return {
    key,
    done() {
      /* 键不回收复用：下次提交由 newSubmitIntent 生成新键 */
    },
  };
}

/** 幂等键请求头名（与后端 idempotency.decorator.ts 的 IDEMPOTENCY_HEADER 一致） */
export const IDEMPOTENCY_HEADER = 'x-idempotency-key';
