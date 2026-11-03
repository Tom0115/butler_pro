import { createHash } from 'node:crypto';

// 请求体指纹（2026-11-03 审查）：幂等键只回答「这是不是同一次提交」，不回答「内容还是不是同一份」——
// 键相同而内容不同时（客户端复用键、或租约到期后改完字段重提）静默回放旧响应会把「改了没生效」变成不可解释的现象。
// 归一化后取 sha256：键序无关（重试时对象字面量重排不该被当成不同的提交）、值域无关（数字/字符串按 JSON 语义）。
export function requestFingerprint(body: unknown): string {
  let canonical: string;
  try {
    canonical = stableStringify(body);
  } catch {
    // body 来自 JSON.parse，理论上不可能出现循环引用；真出现也不许冒成 500——退化成一个固定标记，语义等同「指纹不可得」
    canonical = '\u0000unserializable';
  }
  return createHash('sha256').update(canonical).digest('hex');
}

// 稳定序列化：对象键排序；undefined / 函数 / symbol 按 JSON.stringify 语义丢弃（数组内落 null）；NaN/Infinity 落 null
function stableStringify(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
      return Number.isFinite(value) ? JSON.stringify(value) : 'null';
    case 'boolean':
      return value ? 'true' : 'false';
    case 'undefined':
    case 'function':
    case 'symbol':
      return 'null';
    default:
      break;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    // undefined 的键在 JSON.stringify 里会被丢掉，这里保持一致（否则 {a:undefined} 与 {} 会算出两份指纹）
    .filter((k) => record[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`);
  return `{${entries.join(',')}}`;
}
