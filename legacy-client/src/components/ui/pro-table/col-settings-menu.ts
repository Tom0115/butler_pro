import type { DropdownOption } from 'naive-ui';
import type { PanelColumn } from './col-settings-types';

// 「配置展示列」行菜单与调序——纯函数层（无 Vue 依赖，node 原生可测）。
// 行菜单是拖拽的键盘等价通道：上移/下移 + 固定，且禁用态必须与拖拽谓词同口径
//（墙列 movable:false 不可被换位挤动），故 isMovable 一并放这里由菜单与拖拽内核共用。

// 位置墙：movable:false 的列不可拖也不可被挤动
export function isMovable(item: PanelColumn): boolean {
  return item.col.movable !== false;
}

export interface RowMenuContext {
  // entry 形态无固定概念（构造期定格）：false 时菜单只剩「上移/下移/自动调整列宽」
  pinEnabled: boolean;
  // 固定可行性谓词（宿主 pinned-width cap），与拖拽跨区共用
  canPin: (key: string, pos: 'start' | 'end') => boolean;
}

// 上移可行 = 前一位非墙（换位会挤动它）；下移可行 = 后一位非墙
export function rowMenuOptions(
  item: PanelColumn,
  list: readonly PanelColumn[],
  ctx: RowMenuContext,
): DropdownOption[] {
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
    { label: '固定在左侧', key: 'start', disabled: item.pinned === 'start' || !ctx.canPin(item.col.key, 'start') },
    { label: '固定在右侧', key: 'end', disabled: item.pinned === 'end' || !ctx.canPin(item.col.key, 'end') },
    { type: 'divider', key: 'd-none' },
    { label: '取消固定', key: 'none', disabled: item.pinned === false },
  ];
}

// 区内上移/下移：返回新数组；越界返回 null（调用方不发提交，避免空转 emit）
export function moveByStep(
  list: readonly PanelColumn[],
  key: string,
  dir: 'up' | 'down',
): PanelColumn[] | null {
  const idx = list.findIndex((c) => c.col.key === key);
  if (idx < 0) return null;
  const to = dir === 'up' ? idx - 1 : idx + 1;
  if (to < 0 || to >= list.length) return null;
  const next = [...list];
  next.splice(to, 0, ...next.splice(idx, 1));
  return next;
}
