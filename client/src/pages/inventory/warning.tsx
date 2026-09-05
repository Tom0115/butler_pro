import { useState } from 'react';
import { Button, Radio, Space, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import type { StockWarningDto } from '@butler/api-contracts';
import { inventoryApi } from '../../api/inventory';
import { FillTable } from '../../components/fill-table';

/** 库存预警（3.4）：低于下限红（该进货）/ 高于上限黄（积压） */
export default function StockWarningPage() {
  const [type, setType] = useState<'low' | 'high' | undefined>();
  const listQuery = useQuery({
    queryKey: ['inventory', 'warning', type],
    queryFn: () => inventoryApi.warningList({ type }),
  });

  const columns: ColumnsType<StockWarningDto> = [
    { title: '商品编码', dataIndex: 'productCode', width: 90 },
    { title: '商品名称', dataIndex: 'productName', ellipsis: true },
    { title: '规格', dataIndex: 'spec', width: 100, render: (v) => v ?? '—' },
    { title: '当前库存', dataIndex: 'qty', width: 90, render: (v: number) => (
        <Typography.Text strong style={{ color: '#cf1322' }}>{v}</Typography.Text>
      ) },
    { title: '下限', dataIndex: 'minStock', width: 80 },
    { title: '上限', dataIndex: 'maxStock', width: 80, render: (v) => v ?? '—' },
    {
      title: '预警',
      dataIndex: 'warningType',
      width: 90,
      render: (v: StockWarningDto['warningType']) =>
        v === 'low' ? (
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
      <FillTable
        tableKey="inventory.warning"
        rowKey="productId"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        pagination={false}
        locale={{ emptyText: '暂无预警商品' }}
        footer={() => (
          <Typography.Text type="secondary">
            设了库存下限/上限的商品在此预警（商品管理中设值）；金额口径：库存金额 = 库存 × 当前均价（M6 报表）。
          </Typography.Text>
        )}
      />
    </div>
  );
}
