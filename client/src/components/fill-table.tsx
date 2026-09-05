import type { TableProps } from 'antd';
import { Table } from 'antd';

/**
 * scroll.y 的真值占位：仅为触发 antd fixHeader 结构（表头/表体分离 + 横向滚动同步）。
 * 表体实际高度由 index.css 的 .fill-table flex 链接管（内联 max-height 被 CSS !important 覆盖为 none），
 * 因此这里的数值不参与真实布局。
 */
const FILL_Y_PLACEHOLDER = 300;

/**
 * 满高表格：配合页根 `.fill-page` 使用，撑满标题/筛选区以外的剩余高度。
 * 表体在自身容器内纵向滚动（必要时横向），表头常驻吸顶，分页固定在底部——
 * 外层 Content 与页面整体不产生滚动条（避免双层滚动）。
 */
export function FillTable<RecordType extends object>({
  className,
  scroll,
  ...rest
}: TableProps<RecordType>) {
  return (
    <div className={className ? `fill-table ${className}` : 'fill-table'}>
      <Table<RecordType> {...rest} scroll={{ ...scroll, y: scroll?.y ?? FILL_Y_PLACEHOLDER }} />
    </div>
  );
}
