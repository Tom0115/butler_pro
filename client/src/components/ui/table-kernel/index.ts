// 表格内核（table-kernel）：与"编辑性"无关的表格工程原语，供 EntryTable / DisplayTable 共用——
// 列宽拖拽+持久化、列显隐/顺序/持久化（面板视图）、对齐/宽度解析工具、最小列形状。
// 编辑态原语（激活格/键盘流/候选）不在此层，归 EntryTable。
export type { KernelColumn } from './types';
export { alignClass, cssWidth } from './cell';
export { useColumnWidth } from './use-column-width';
export { useColumnSettings } from './use-column-settings';
export { default as ColumnSettingsPanel } from './ColumnSettingsPanel.vue';
