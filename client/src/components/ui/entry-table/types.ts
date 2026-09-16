// 开单表格行：键值对（列 key → 单元格值），由消费方定义行结构
export type EntryRow = Record<string, string | number | null | undefined>;

/**
 * 开单表格列定义（动态传入，非固定列）：
 * - editable = false 的列只展示（配合 format 做合计/换算列，如折扣价、金额）
 * - slot 列完全交给消费方渲染（如商品搜索格），不参与 Enter 跳格
 * - 列宽走 colgroup（table-layout: fixed）：未给 width 的列均分剩余空间；所有列都定宽时，
 *   宽屏余量如何分配由浏览器决定——想让某列（如备注）吃掉余量，就不要给它 width
 */
export interface EntryColumn {
  // 列 key（对应行对象的属性名）
  key: string;
  // 表头文案
  label: string;
  // 列宽：数字按 px，字符串原样（如 '15%'）；未给 width 的列均分剩余空间
  // （拖拽调整列宽时，增量由未定宽的弹性列吸收；所有列都定宽时表格总宽跟随列宽之和）
  width?: number | string;
  align?: 'left' | 'center' | 'right';
  // 是否可编辑（点击出输入框），默认 true
  editable?: boolean;
  placeholder?: string;
  // 输入框键盘类型（触屏设备弹对应键盘）：数量/金额列用 'decimal'
  inputMode?: 'text' | 'decimal' | 'numeric';
  // 拖拽调宽的下限（px），默认 60
  minWidth?: number;
  // 是否允许拖拽调整列宽，默认 true（表头右缘手柄，双击手柄重置回列定义宽度）
  resizable?: boolean;
  // 非编辑态展示格式化（如金额两位小数）
  format?: (row: Record<string, unknown>) => string;
  // 自定义单元格插槽名（优先于编辑/展示）
  slot?: string;
}
