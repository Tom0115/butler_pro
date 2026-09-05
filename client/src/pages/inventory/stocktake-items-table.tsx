import { InputNumber, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { StocktakeDto } from '@butler/api-contracts';
import { money } from '../../utils/format';
import { cmpMoney, subText } from '../../utils/money';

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
  const columns: ColumnsType<NonNullable<StocktakeDto['items']>[number]> = [
    { title: '商品', dataIndex: 'productName', ellipsis: true },
    { title: '编码', dataIndex: 'productCode', width: 70 },
    { title: '单位', dataIndex: 'unitName', width: 55, render: (v) => v ?? '—' },
    { title: '账面数', dataIndex: 'bookQty', width: 80 },
    {
      title: '实盘数',
      dataIndex: 'actualQty',
      width: 120,
      render: (v: string | null, record) =>
        canEdit ? (
          <InputNumber
            stringMode
            min="0"
            precision={2}
            value={editRows[record.id] ?? v ?? undefined}
            onChange={(val) => setEditRows({ ...editRows, [record.id]: val ?? '0' })}
            style={{ width: 100 }}
          />
        ) : (
          v ?? '未盘'
        ),
    },
    {
      title: '差异',
      dataIndex: 'diffQty',
      width: 80,
      render: (v: string | null, record) => {
        const d = v ?? (editRows[record.id] != null ? subText(editRows[record.id], record.bookQty) : null);
        if (d == null) return '—';
        return (
          <Typography.Text type={cmpMoney(d, '0') > 0 ? 'warning' : cmpMoney(d, '0') < 0 ? 'danger' : undefined}>
            {cmpMoney(d, '0') > 0 ? `+${money(d).slice(1)}` : money(d)}
          </Typography.Text>
        );
      },
    },
  ];
  return <Table rowKey="id" size="small" columns={columns} dataSource={detail.items ?? []} pagination={false} />;
}
