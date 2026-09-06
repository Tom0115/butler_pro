import { InputNumber, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import type { StocktakeDto } from '@butler/api-contracts';
import { money } from '../../utils/format';
import { cmpMoney, subText } from '../../utils/money';
import { AgTable, type AgTableColumn } from '../../components/ag-table';

interface StocktakeItemsTableProps {
  detail: StocktakeDto;
  /** draft 且有权限时可编辑实盘数 */
  canEdit: boolean;
  /** 未保存的实盘录入（itemId → 实盘数） */
  editRows: Record<number, string>;
  setEditRows: (v: Record<number, string>) => void;
}

/** 盘点明细表：账面数 / 实盘录入 / 差异预览（差异 = 实盘 − 账面，正盘盈负盘亏） */
export function StocktakeItemsTable({ detail, canEdit, editRows, setEditRows }: StocktakeItemsTableProps) {
  type Item = NonNullable<StocktakeDto['items']>[number];

  const columns: AgTableColumn<Item>[] = [
    { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
    { field: 'productCode', headerName: '编码', width: 70 },
    { field: 'unitName', headerName: '单位', width: 55, valueFormatter: (p) => p.value ?? '—' },
    { field: 'bookQty', headerName: '账面数', width: 80 },
    {
      colId: 'actualQty',
      headerName: '实盘数',
      width: 130,
      cellRenderer: (p: ICellRendererParams<Item>) => {
        const record = p.data;
        if (!record) return null;
        return canEdit ? (
          <InputNumber
            stringMode
            min="0"
            precision={2}
            value={editRows[record.id] ?? record.actualQty ?? undefined}
            onChange={(val) => setEditRows({ ...editRows, [record.id]: val ?? '0' })}
            style={{ width: 100 }}
          />
        ) : (
          (record.actualQty ?? '未盘')
        );
      },
    },
    {
      colId: 'diffQty',
      headerName: '差异',
      width: 90,
      cellRenderer: (p: ICellRendererParams<Item>) => {
        const record = p.data;
        if (!record) return null;
        const d = record.diffQty ?? (editRows[record.id] != null ? subText(editRows[record.id], record.bookQty) : null);
        if (d == null) return '—';
        return (
          <Typography.Text type={cmpMoney(d, '0') > 0 ? 'warning' : cmpMoney(d, '0') < 0 ? 'danger' : undefined}>
            {cmpMoney(d, '0') > 0 ? `+${money(d).slice(1)}` : money(d)}
          </Typography.Text>
        );
      },
    },
  ];

  return (
    <AgTable<Item>
      rowKey="id"
      size="small"
      gridOptions={{ domLayout: 'autoHeight' }}
      columns={columns}
      rowData={detail.items ?? []}
    />
  );
}
