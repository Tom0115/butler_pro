import { createHash } from 'node:crypto';

function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(record[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function hashIdempotencyRequest(dto: unknown): string {
  const payload = { ...(dto as Record<string, unknown>) };
  delete payload.idempotencyKey;
  return createHash('sha256').update(canonical(payload)).digest('hex');
}
