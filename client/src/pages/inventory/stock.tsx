import { useState } from 'react';
import { Cascader, Input, Tag, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { useQuery } from '@tanstack/react-query';
import type { StockItemDto } from '@butler/api-contracts';
import { catalogApi } from '../../api/catalog';
import { inventoryApi } from '../../api/inventory';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';

/**
 * 实时库存（3.4）：库存是单据的副产品，本页只读展示——
 * 按分类筛选，列：商品、库存数量、库存下限、预警状态（低红高黄）。
 */

const WARNING_TAG: Record<'low' | 'high', { color: string; text: string }> = {
  low: { color: 'red', text: '低于下限，该进货' },
  high: { color: 'orange', text: '高于上限，积压' },
};

export default function StockPage() {
  const [categoryId, setCategoryId] = useState<number | undefined>();
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();

  const listQuery = useQuery({
    queryKey: ['inventory', 'stock', { page, pageSize, categoryId, keyword: debouncedKeyword }],
    queryFn: () =>
      inventoryApi.stockList({
        page,
        pageSize,
        categoryId,
        keyword: debouncedKeyword || undefined,
      }),
    placeholderData: (prev) => prev,
  });

  const categoryQuery = useQuery({
    queryKey: ['catalog', 'category', ''],
    queryFn: () => catalogApi.categoryTree({}),
  });

  const cascaderOptions = (categoryQuery.data?.list ?? []).map((p) => ({
    value: p.id,
    label: p.name,
    children: p.children.length ? p.children.map((c) => ({ value: c.id, label: c.name })) : undefined,
  }));

  const columns: AgTableColumn<StockItemDto>[] = [
    { field: 'productCode', headerName: '商品编码', width: 100 },
    {
      field: 'productName',
      headerName: '商品名称',
      flex: 1,
      minWidth: 160,
      tooltipField: 'productName',
      valueFormatter: (p) => (p.data?.spec ? `${p.value}（${p.data.spec}）` : p.value),
    },
    { field: 'categoryName', headerName: '分类', width: 110 },
    { field: 'unitName', headerName: '单位', width: 70, valueFormatter: (p) => p.value ?? '—' },
    { field: 'qty', headerName: '库存数量', width: 100 },
    { field: 'minStock', headerName: '库存下限', width: 100, valueFormatter: (p) => p.value ?? '—' },
    { field: 'maxStock', headerName: '库存上限', width: 100, valueFormatter: (p) => p.value ?? '—' },
    {
      field: 'warningType',
      headerName: '预警状态',
      width: 150,
      cellRenderer: (p: ICellRendererParams<StockItemDto, StockItemDto['warningType']>) =>
        p.value ? <Tag color={WARNING_TAG[p.value].color}>{WARNING_TAG[p.value].text}</Tag> : <Tag>正常</Tag>,
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>实时库存</Typography.Title>
      <div style={{ marginBottom: 12, display: 'flex', gap: 12 }}>
        <Cascader
          placeholder="按分类筛选"
          style={{ width: 220 }}
          options={cascaderOptions}
          changeOnSelect
          value={categoryId != null ? [categoryId] : undefined}
          onChange={(v) => {
            setCategoryId(v?.length ? (v[v.length - 1] as number) : undefined);
            setPage(1);
          }}
          allowClear
        />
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
      </div>
      <AgTable
        rowKey="productId"
        persistenceKey="inventory.stock"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />
    </div>
  );
}
