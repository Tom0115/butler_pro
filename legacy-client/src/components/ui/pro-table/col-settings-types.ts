import type { ProColumn } from './types';

// 「配置展示列」面板的数据形状（面板与 SortableJS 装配、行菜单、分区切分三者共用）。
// 分出来是为了让 col-settings-menu.ts / col-settings-zones.ts 不必从 .vue 反向取类型。

// 面板一行 = 业务列 + 当前固定态
export interface PanelColumn {
  col: ProColumn;
  pinned: 'start' | 'end' | false;
}

// 面板提交的三分区布局（keys 全量；start/end 同时是 columnPinning 数组序）
export interface PanelLayout {
  start: string[];
  center: string[];
  end: string[];
}

export type ZoneKey = 'start' | 'center' | 'end';
