import type { TablePanelLayout } from '../core/types';

export interface PanelColumnData {
  key: string;
  title: string;
  hideable?: boolean;
  movable?: boolean;
}

export interface PanelColumn {
  col: PanelColumnData;
  pinned: 'left' | 'right' | false;
}

export type PanelLayout = TablePanelLayout;

export type ZoneKey = 'left' | 'center' | 'right';
