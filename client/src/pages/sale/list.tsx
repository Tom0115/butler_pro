import { useEffect, useState } from 'react';
import { App, Button, Input, Popconfirm, Space, Tabs, Tag, Typography } from 'antd';
import type { ICellRendererParams, ValueFormatterParams } from 'ag-grid-community';
import { ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import {
  PAYMENT_METHOD_NAMES,
  SALES_ORDER_STATUS_NAMES,
  SALES_PAYMENT_STATUS_NAMES,
  type SalesOrderDto,
  type SalesOrderStatus,
} from '@butler/api-contracts';
import { salesApi } from '../../api/sales';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';
import { useConfirmWithReason } from '../../hooks/use-confirm-with-reason';
import { usePermission } from '../../hooks/use-permission';
import { money } from '../../utils/format';
import { SALES_STATUS_COLOR, SALES_TAB_ITEMS } from './constants';
import { SalesDetailDrawer } from './sales-detail-drawer';

/** 销售单列表（3.3）：待出库可【执行出库】；作废仅管理员 */
export default function SalesListPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const confirmWithReason = useConfirmWithReason();
  const { has } = usePermission();
  const canVoid = has('sale.void');

  const [status, setStatus] = useState<SalesOrderStatus | undefined>();
  const [keyword, setKeyword] = useState('');
  const [detailId, setDetailId] = useState<number | null>(null);
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();

  const listQuery = useQuery({
    queryKey: ['sale', 'list', { page, pageSize, status, keyword: debouncedKeyword }],
    queryFn: () => salesApi.salesList({ page, pageSize, status, keyword: debouncedKeyword || undefined }),
    placeholderData: (prev) => prev,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setSearchParams({}, { replace: true });
      listQuery.refetch();
    }
  }, []);

  const executeMut = useMutation({
    mutationFn: (id: number) => salesApi.salesExecute({ id }),
    onSuccess: () => {
      message.success('出库成功');
      queryClient.invalidateQueries({ queryKey: ['sale'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  const cancelMut = useMutation({
    mutationFn: (args: { id: number; cancelReason: string }) => salesApi.salesCancel(args),
    onSuccess: () => {
      message.success('已作废（库存与账款已回滚）');
      queryClient.invalidateQueries({ queryKey: ['sale'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  function onCancel(id: number) {
    confirmWithReason({
      title: '作废销售单',
      placeholder: '请填写作废原因（必填）',
      okText: '确认作废',
      emptyMessage: '请填写作废原因',
      onConfirm: (reason) =>
        new Promise<void>((resolve) => {
          cancelMut.mutate({ id, cancelReason: reason }, { onSuccess: () => resolve() });
        }),
    });
  }

  const columns: AgTableColumn<SalesOrderDto>[] = [
    {
      field: 'orderNo',
      headerName: '单号',
      width: 160,
      cellRenderer: (p: ICellRendererParams<SalesOrderDto, string>) => (
        <Button type="link" size="small" style={{ paddingLeft: 0 }} onClick={() => p.data && setDetailId(p.data.id)}>
          {p.value}
        </Button>
      ),
    },
    {
      field: 'customerName',
      headerName: '客户',
      width: 140,
      tooltipField: 'customerName',
      valueFormatter: (p) => p.value ?? '散客',
    },
    { field: 'totalAmount', headerName: '金额', width: 100, valueFormatter: (p) => money(p.value) },
    { field: 'paidAmount', headerName: '已收', width: 100, valueFormatter: (p) => money(p.value) },
    {
      field: 'paymentStatus',
      headerName: '收款',
      width: 90,
      cellRenderer: (p: ICellRendererParams<SalesOrderDto, SalesOrderDto['paymentStatus']>) => (
        <Tag color={p.value === 'paid' ? 'green' : p.value === 'partial' ? 'orange' : 'red'}>
          {p.value != null ? SALES_PAYMENT_STATUS_NAMES[p.value] : ''}
        </Tag>
      ),
    },
    {
      field: 'paymentMethod',
      headerName: '方式',
      width: 80,
      valueFormatter: (p: ValueFormatterParams<SalesOrderDto, SalesOrderDto['paymentMethod']>) =>
        p.value != null ? PAYMENT_METHOD_NAMES[p.value] : '',
    },
    {
      field: 'status',
      headerName: '状态',
      width: 90,
      cellRenderer: (p: ICellRendererParams<SalesOrderDto, SalesOrderStatus>) =>
        p.value == null ? null : (
          <Tag color={SALES_STATUS_COLOR[p.value]}>{SALES_ORDER_STATUS_NAMES[p.value]}</Tag>
        ),
    },
    { field: 'saleDate', headerName: '销售日期', width: 110 },
    {
      field: 'remark',
      headerName: '备注',
      flex: 1,
      minWidth: 120,
      tooltipField: 'remark',
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'creatorName', headerName: '开单人', width: 90 },
    {
      colId: 'actions',
      headerName: '操作',
      width: 170,
      pinned: 'right',
      cellRenderer: (p: ICellRendererParams<SalesOrderDto>) => {
        const row = p.data;
        if (!row) return null;
        return (
          <Space size={0}>
            {row.canExecute && (
              <Popconfirm
                title="执行出库将扣减库存，确认？"
                onConfirm={() => executeMut.mutate(row.id)}
              >
                <Button type="link" size="small">
                  执行出库
                </Button>
              </Popconfirm>
            )}
            {row.canEdit && (
              <Button type="link" size="small" onClick={() => navigate(`/sale/edit/${row.id}`)}>
                编辑
              </Button>
            )}
            {row.status === 'completed' && (
              <Button
                type="link"
                size="small"
                onClick={() => window.open(`/sale/print/${row.id}`, '_blank')}
              >
                打印
              </Button>
            )}
            {row.status === 'completed' && (
              <Button
                type="link"
                size="small"
                onClick={() => navigate(`/sale/return?from=${row.id}`)}
              >
                退换货
              </Button>
            )}
            {row.canCancel && canVoid && (
              <Popconfirm title="作废后整单回滚，确认？" onConfirm={() => onCancel(row.id)}>
                <Button type="link" size="small" danger>
                  作废
                </Button>
              </Popconfirm>
            )}
            <Button type="link" size="small" onClick={() => setDetailId(row.id)}>
              详情
            </Button>
          </Space>
        );
      },
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>销售单</Typography.Title>
      <Space style={{ marginBottom: 12 }} wrap>
        <Input.Search
          placeholder="单号 / 客户"
          style={{ width: 220 }}
          allowClear
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        <Button type="primary" onClick={() => navigate('/sale/pos')}>
          去开单
        </Button>
      </Space>

      <Tabs
        activeKey={status ?? 'all'}
        items={SALES_TAB_ITEMS}
        onChange={(k) => {
          setStatus(k === 'all' ? undefined : (k as SalesOrderStatus));
          setPage(1);
        }}
      />

      <AgTable
        rowKey="id"
        persistenceKey="sale.list"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <SalesDetailDrawer detailId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}
