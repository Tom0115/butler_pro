import type { AccessorFn, ColumnDef } from '@tanstack/vue-table';
import type { ProFeatures } from './features';
import type { ProColumn, ProRow } from './types';

// ProColumn → TanStack ColumnDef 适配层：列模型进引擎（顺序/显隐/尺寸/排序取值），业务定义
// 整份挂 meta.biz——皮肤渲染、编辑域谓词、配置面板全从 meta 取回，不二次映射。
// accessorFn 统一承载排序取值（sortValue 声明值，缺省字段原值）；渲染不走 getValue
//（手写 span/input 分支直读 row[key]，保留原位写行对象的行身份铁律）
export function toColumnDefs<Row extends ProRow>(
  columns: ProColumn[],
): ColumnDef<ProFeatures, Row>[] {
  return columns.map((col) => {
    const accessor = ((row: Row) =>
      col.sortValue ? col.sortValue(row) : (row[col.key] ?? null)) as AccessorFn<Row, unknown>;
    const def: ColumnDef<ProFeatures, Row> = {
      id: col.key,
      accessorFn: accessor,
      header: col.title,
      enableHiding: col.hideable !== false,
      enableSorting: !!col.sorter,
      // 排序三态恒 asc → desc → 无：TanStack 对数值列默认 desc-first（getAutoSortDir 按值类型
      // 推断），与 antd/AG Grid 的 asc-first 用户预期相反，显式钉住
      sortDescFirst: false,
      // 数值宽进 sizing（弹性列不声明 size，渲染层 widthOf 处理）
      ...(typeof col.width === 'number' ? { size: col.width } : {}),
      minSize: col.minWidth ?? 60,
      meta: { biz: col },
    };
    if (typeof col.sortFn === 'function') {
      const compare = col.sortFn;
      def.sortFn = (a, b, columnId) => compare(a.getValue(columnId), b.getValue(columnId));
    } else if (col.sortFn) {
      def.sortFn = col.sortFn;
    }
    return def;
  });
}
