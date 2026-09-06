import { useState } from 'react';
import { Button, Radio, Space, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import type { StockWarningDto } from '@butler/api-contracts';
import { inventoryApi } from '../../api/inventory';
import { AgTable, type AgTableColumn } from '../../components/ag-table';

/** 库存预警（3.4）：低于下限红（该进货）/ 高于上限黄（积压） */
export default function StockWarningPage() {
  const [type, setType] = useState<'low' | 'high' | undefined>();
  const listQuery = useQuery({
    queryKey: ['inventory', 'warning', type],
    queryFn: () => inventoryApi.warningList({ type }),
  });

  const columns: AgTableColumn<StockWarningDto>[] = [
    { field: 'productCode', headerName: '商品编码', width: 90 },
    { field: 'productName', headerName: '商品名称', flex: 1, minWidth: 140, tooltipField: 'productName' },
    { field: 'spec', headerName: '规格', width: 100, valueFormatter: (p) => p.value ?? '—' },
    {
      field: 'qty',
      headerName: '当前库存',
      width: 90,
      cellRenderer: (p: ICellRendererParams<StockWarningDto, number>) => (
        <Typography.Text strong style={{ color: '#cf1322' }}>{p.value}</Typography.Text>
      ),
    },
    { field: 'minStock', headerName: '下限', width: 80 },
    { field: 'maxStock', headerName: '上限', width: 80, valueFormatter: (p) => p.value ?? '—' },
    {
      field: 'warningType',
      headerName: '预警',
      width: 150,
      cellRenderer: (p: ICellRendererParams<StockWarningDto, StockWarningDto['warningType']>) =>
        p.value === 'low' ? (
          <Typography.Text type="danger">低于下限，该进货</Typography.Text>
        ) : (
          <Typography.Text type="warning">高于上限，积压</Typography.Text>
        ),
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>库存预警</Typography.Title>
      <Space style={{ marginBottom: 12 }}>
        <Radio.Group
          value={type ?? 'all'}
          onChange={(e) => setType(e.target.value === 'all' ? undefined : e.target.value)}
          options={[
            { value: 'all', label: '全部' },
            { value: 'low', label: '低于下限' },
            { value: 'high', label: '高于上限' },
          ]}
          optionType="button"
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
      </Space>
      <AgTable
        rowKey="productId"
        persistenceKey="inventory.warning"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        emptyText="暂无预警商品"
      />
      <Typography.Text type="secondary" style={{ paddingTop: 8 }}>
        设了库存下限/上限的商品在此预警（商品管理中设值）；金额口径：库存金额 = 库存 × 当前均价（M6 报表）。
      </Typography.Text>
    </div>
  );
}
