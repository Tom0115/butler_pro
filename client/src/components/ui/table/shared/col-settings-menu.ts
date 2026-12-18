import type { DropdownOption } from 'naive-ui';
import type { PanelColumn } from './col-settings-types';

export function isMovable(item: PanelColumn): boolean {
  return item.col.movable !== false;
}

export interface RowMenuContext {
  pinEnabled: boolean;
  canPin: (key: string, pos: 'left' | 'right') => boolean;
}

export function rowMenuOptions(item: PanelColumn, list: readonly PanelColumn[], ctx: RowMenuContext): DropdownOption[] {
  const idx = list.findIndex((c) => c.col.key === item.col.key);
  const move: DropdownOption[] = [
    { label: '上移', key: 'up', disabled: idx <= 0 || !isMovable(list[idx - 1]!) },
    {
      label: '下移',
      key: 'down',
      disabled: idx < 0 || idx >= list.length - 1 || !isMovable(list[idx + 1]!),
    },
  ];
  if (!ctx.pinEnabled) {
    return [...move, { type: 'divider', key: 'd-size' }, { label: '自动调整列宽', key: 'autosize' }];
  }
  return [
    ...move,
    { type: 'divider', key: 'd-size' },
    { label: '自动调整列宽', key: 'autosize' },
    { type: 'divider', key: 'd-pin' },
    { label: '固定在左侧', key: 'left', disabled: item.pinned === 'left' || !ctx.canPin(item.col.key, 'left') },
    { label: '固定在右侧', key: 'right', disabled: item.pinned === 'right' || !ctx.canPin(item.col.key, 'right') },
    { type: 'divider', key: 'd-none' },
    { label: '取消固定', key: 'none', disabled: item.pinned === false },
  ];
}

export function moveByStep(list: readonly PanelColumn[], key: string, dir: 'up' | 'down'): PanelColumn[] | null {
  const idx = list.findIndex((c) => c.col.key === key);
  if (idx < 0) return null;
  const to = dir === 'up' ? idx - 1 : idx + 1;
  if (to < 0 || to >= list.length) return null;
  const next = [...list];
  next.splice(to, 0, ...next.splice(idx, 1));
  return next;
}
