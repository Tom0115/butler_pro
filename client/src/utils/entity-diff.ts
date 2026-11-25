export interface EntityDiff<T> {
  patch: Partial<T>;
  changed: boolean;
}

export function diffFields<K extends string, T extends object>(
  fields: readonly K[],
  next: T,
  baseline: T,
): EntityDiff<T> {
  const source = next as Record<string, unknown>;
  const target = baseline as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of fields) {
    if (source[key] !== target[key]) patch[key] = source[key];
  }
  return { patch: patch as Partial<T>, changed: Object.keys(patch).length > 0 };
}
