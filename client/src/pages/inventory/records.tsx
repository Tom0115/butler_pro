import { useState } from 'react';
import { Input, Select, Space, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { useQuery } from '@tanstack/react-query';
import type { InventoryRecordDto } from '@butler/api-contracts';
import { INVENTORY_BIZ_TYPE_NAMES } from '@butler/api-contracts';
import { inventoryApi } from '../../api/inventory';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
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

  const columns: AgTableColumn<InventoryRecordDto>[] = [
    { field: 'createdAt', headerName: '时间', width: 160 },
    { field: 'productCode', headerName: '商品编码', width: 90 },
    { field: 'productName', headerName: '商品名称', flex: 1, minWidth: 140, tooltipField: 'productName' },
    {
      field: 'changeQty',
      headerName: '变动数量',
      width: 90,
      cellRenderer: (p: ICellRendererParams<InventoryRecordDto, number>) => (
        <Typography.Text type={p.value != null && p.value > 0 ? 'success' : 'danger'} strong>
          {p.value != null ? (p.value > 0 ? `+${p.value}` : p.value) : '—'}
        </Typography.Text>
      ),
    },
    { field: 'afterQty', headerName: '结存', width: 90 },
    { field: 'bizTypeName', headerName: '类型', width: 90 },
    {
      field: 'remark',
      headerName: '说明',
      width: 220,
      tooltipField: 'remark',
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'operatorName', headerName: '操作人', width: 90, valueFormatter: (p) => p.value ?? '—' },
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
      <AgTable
        rowKey="id"
        persistenceKey="inventory.records"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />
    </div>
  );
}
