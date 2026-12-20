export type SelectionPhase = 'all' | 'some' | 'none';

export function pageSelectionPhase(
  pageKeys: readonly string[],
  selected: ReadonlySet<string>,
): SelectionPhase {
  if (pageKeys.length === 0) return 'none';
  let hits = 0;
  for (const key of pageKeys) {
    if (selected.has(key)) hits += 1;
  }
  if (hits === 0) return 'none';
  return hits === pageKeys.length ? 'all' : 'some';
}

export function togglePageSelection(
  current: readonly string[],
  pageKeys: readonly string[],
): string[] {
  const selected = new Set(current);
  if (pageSelectionPhase(pageKeys, selected) === 'all') {
    for (const key of pageKeys) selected.delete(key);
    return [...selected];
  }
  for (const key of pageKeys) selected.add(key);
  return [...selected];
}

export function toggleRowSelection(current: readonly string[], key: string): string[] {
  const selected = new Set(current);
  if (selected.has(key)) selected.delete(key);
  else selected.add(key);
  return [...selected];
}
