import { useState } from 'react';
import { Cascader, Input, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useQuery } from '@tanstack/react-query';
import type { StockItemDto } from '@butler/api-contracts';
import { catalogApi } from '../../api/catalog';
import { inventoryApi } from '../../api/inventory';
import { FillTable } from '../../components/fill-table';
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

  const columns: ColumnsType<StockItemDto> = [
    { title: '商品编码', dataIndex: 'productCode', width: 100 },
    {
      title: '商品名称',
      dataIndex: 'productName',
      ellipsis: true,
      render: (v: string, row) => (row.spec ? `${v}（${row.spec}）` : v),
    },
    { title: '分类', dataIndex: 'categoryName', width: 110 },
    { title: '单位', dataIndex: 'unitName', width: 70, render: (v) => v ?? '—' },
    { title: '库存数量', dataIndex: 'qty', width: 100 },
    { title: '库存下限', dataIndex: 'minStock', width: 100, render: (v) => v ?? '—' },
    { title: '库存上限', dataIndex: 'maxStock', width: 100, render: (v) => v ?? '—' },
    {
      title: '预警状态',
      dataIndex: 'warningType',
      width: 150,
      render: (v: StockItemDto['warningType']) =>
        v ? <Tag color={WARNING_TAG[v].color}>{WARNING_TAG[v].text}</Tag> : <Tag>正常</Tag>,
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
      <FillTable
        tableKey="inventory.stock"
        rowKey="productId"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 900 }}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />
    </div>
  );
}
