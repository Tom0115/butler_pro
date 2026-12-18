import type { TablePanelLayout, TablePinState } from './types';

export function effectiveOrder(declared: readonly string[], savedOrder: readonly string[]): string[] {
  const declaredSet = new Set(declared);
  const savedSet = new Set(savedOrder);
  const ordered = savedOrder.filter((key) => declaredSet.has(key));
  const appended = declared.filter((key) => !savedSet.has(key));
  return [...ordered, ...appended];
}

export interface VisibilitySpec {
  key: string;
  hideable?: boolean;
  defaultHidden?: boolean;
}

export function effectiveVisibleKeys<Column extends VisibilitySpec>(
  columns: readonly Column[],
  overrides: Record<string, boolean>,
): Set<string> {
  const visible = new Set<string>();
  for (const column of columns) {
    const override = overrides[column.key];
    if (override !== undefined && column.hideable !== false) {
      if (override) visible.add(column.key);
      continue;
    }
    if (column.hideable === false || !column.defaultHidden) visible.add(column.key);
  }
  return visible;
}

export function partitionKeys(keys: readonly string[], pin: TablePinState): TablePanelLayout {
  const keySet = new Set(keys);
  const left = pin.left.filter((key) => keySet.has(key));
  const right = pin.right.filter((key) => keySet.has(key));
  const pinned = new Set([...left, ...right]);
  const center = keys.filter((key) => !pinned.has(key));
  return { left, center, right };
}

export function renderSequence(layout: TablePanelLayout): string[] {
  return [...layout.left, ...layout.center, ...layout.right];
}

export interface WidthSpec {
  width?: number | string;
  lockWidth?: boolean;
}

export function effectiveWidthOf(spec: WidthSpec, override: number | undefined, baseline: number | undefined): number | null {
  if (override != null && override > 0) return override;
  const declared = typeof spec.width === 'number' && spec.width > 0 ? spec.width : null;
  if (spec.lockWidth && declared != null) return declared;
  if (baseline != null && baseline > 0) return baseline;
  return declared;
}

export function panelLayoutEqual(a: TablePanelLayout, b: TablePanelLayout): boolean {
  const same = (x: readonly string[], y: readonly string[]) =>
    x.length === y.length && x.every((key, index) => key === y[index]);
  return same(a.left, b.left) && same(a.center, b.center) && same(a.right, b.right);
}

export interface StickyWidthSource {
  key: string;
  pin: 'left' | 'right' | null;
  widthPx: number | null;
}

export interface StickyOffset {
  side: 'left' | 'right';
  px: number;
}

export function stickyOffsetsOf(
  columns: readonly StickyWidthSource[],
  leadWidthPx: number,
): Map<string, StickyOffset> {
  const offsets = new Map<string, StickyOffset>();
  let acc = leadWidthPx;
  for (const column of columns) {
    if (column.pin === 'left') {
      offsets.set(column.key, { side: 'left', px: acc });
      acc += column.widthPx ?? 0;
    }
  }
  acc = 0;
  for (let i = columns.length - 1; i >= 0; i--) {
    const column = columns[i]!;
    if (column.pin === 'right') {
      offsets.set(column.key, { side: 'right', px: acc });
      acc += column.widthPx ?? 0;
    }
  }
  return offsets;
}
