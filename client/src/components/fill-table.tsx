import type { TableProps } from 'antd';
import { Table } from 'antd';
import { ResizableHeaderCell, useResizableColumns } from './table-column-resize';
import type { FillColumn } from './table-column-resize';

export type { FillColumn };

/**
 * scroll.y 的真值占位：仅为触发 antd fixHeader 结构（表头/表体分离 + 横向滚动同步）。
 * 表体实际高度由 index.css 的 .fill-table flex 链接管（内联 max-height 被 CSS !important 覆盖为 none），
 * 因此这里的数值不参与真实布局。
 */
const FILL_Y_PLACEHOLDER = 300;

type FillTableProps<RecordType extends object> = Omit<TableProps<RecordType>, 'columns'> & {
  /** 列宽持久化标识（localStorage 按此 key 隔离），同一表格跨刷新/重进保持稳定 */
  tableKey: string;
  /** 列定义：在 antd ColumnType 上扩展 minWidth/maxWidth 拖拽边界（均可省略用默认值） */
  columns?: FillColumn<RecordType>[];
};

/**
 * 满高表格：配合页根 `.fill-page` 使用，撑满标题/筛选区以外的剩余高度。
 * 表体在自身容器内纵向滚动（必要时横向），表头常驻吸顶，分页固定在底部——
 * 外层 Content 与页面整体不产生滚动条（避免双层滚动）。
 * 同时支持表头拖拽调列宽（视觉反馈 / min-max 钳位 / localStorage 持久化，
 * 见 table-column-resize.tsx），所有列必须传 tableKey 才启用。
 */
export function FillTable<RecordType extends object>({
  tableKey,
  className,
  columns,
  scroll,
  components,
  ...rest
}: FillTableProps<RecordType>) {
  const { columns: mergedColumns, scrollX } = useResizableColumns<RecordType>({
    tableKey,
    columns: columns ?? [],
    baseX: typeof scroll?.x === 'number' ? scroll.x : undefined,
  });
  return (
    <div className={className ? `fill-table ${className}` : 'fill-table'}>
      <Table<RecordType>
        {...rest}
        columns={mergedColumns}
        scroll={{
          ...scroll,
          ...(scrollX != null ? { x: scrollX } : null),
          y: scroll?.y ?? FILL_Y_PLACEHOLDER,
        }}
        components={{ ...components, header: { ...components?.header, cell: ResizableHeaderCell } }}
      />
    </div>
  );
}
