import { useState } from 'react';
import { Input, Select, Space, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useQuery } from '@tanstack/react-query';
import type { InventoryRecordDto } from '@butler/api-contracts';
import { INVENTORY_BIZ_TYPE_NAMES } from '@butler/api-contracts';
import { inventoryApi } from '../../api/inventory';
import { FillTable } from '../../components/fill-table';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';

const BIZ_TYPES = Object.entries(INVENTORY_BIZ_TYPE_NAMES).map(([value, label]) => ({ value, label }));

/** 出入库流水（3.4，只读）：全部库存变动明细，A1 可追溯 */
export default function InventoryRecordsPage() {
  const [bizType, setBizType] = useState<string | undefined>();
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();

  const listQuery = useQuery({
    queryKey: ['inventory', 'records', { page, pageSize, bizType, keyword: debouncedKeyword }],
    queryFn: () =>
      inventoryApi.recordList({
        page,
        pageSize,
        bizType,
        keyword: debouncedKeyword || undefined,
      }),
    placeholderData: (prev) => prev,
  });

  const columns: ColumnsType<InventoryRecordDto> = [
    { title: '时间', dataIndex: 'createdAt', width: 160 },
    { title: '商品编码', dataIndex: 'productCode', width: 90 },
    { title: '商品名称', dataIndex: 'productName', ellipsis: true },
    {
      title: '变动数量',
      dataIndex: 'changeQty',
      width: 90,
      render: (v: number) => (
        <Typography.Text type={v > 0 ? 'success' : 'danger'} strong>
          {v > 0 ? `+${v}` : v}
        </Typography.Text>
      ),
    },
    { title: '结存', dataIndex: 'afterQty', width: 90 },
    { title: '类型', dataIndex: 'bizTypeName', width: 90 },
    { title: '说明', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
    { title: '操作人', dataIndex: 'operatorName', width: 90, render: (v) => v ?? '—' },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>出入库流水</Typography.Title>
      <Space style={{ marginBottom: 12 }} wrap>
        <Input.Search
          placeholder="商品名称 / 编码"
          style={{ width: 200 }}
          allowClear
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
        />
        <Select
          placeholder="类型"
          style={{ width: 120 }}
          allowClear
          value={bizType}
          options={BIZ_TYPES}
          onChange={(v) => {
            setBizType(v);
            setPage(1);
          }}
        />
      </Space>
      <FillTable
        tableKey="inventory.records"
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1000 }}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />
    </div>
  );
}
