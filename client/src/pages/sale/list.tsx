import { useEffect, useState } from 'react';
import { App, Button, Input, Popconfirm, Space, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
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
import { FillTable } from '../../components/fill-table';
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

  const columns: ColumnsType<SalesOrderDto> = [
    {
      title: '单号',
      dataIndex: 'orderNo',
      width: 160,
      render: (v, row) => (
        <Button type="link" size="small" style={{ paddingLeft: 0 }} onClick={() => setDetailId(row.id)}>
          {v}
        </Button>
      ),
    },
    { title: '客户', dataIndex: 'customerName', width: 140, ellipsis: true, render: (v) => v ?? '散客' },
    { title: '金额', dataIndex: 'totalAmount', width: 100, render: money },
    { title: '已收', dataIndex: 'paidAmount', width: 100, render: money },
    {
      title: '收款',
      dataIndex: 'paymentStatus',
      width: 90,
      render: (v: SalesOrderDto['paymentStatus']) => (
        <Tag color={v === 'paid' ? 'green' : v === 'partial' ? 'orange' : 'red'}>
          {SALES_PAYMENT_STATUS_NAMES[v]}
        </Tag>
      ),
    },
    {
      title: '方式',
      dataIndex: 'paymentMethod',
      width: 80,
      render: (v: SalesOrderDto['paymentMethod']) => PAYMENT_METHOD_NAMES[v],
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v: SalesOrderStatus) => <Tag color={SALES_STATUS_COLOR[v]}>{SALES_ORDER_STATUS_NAMES[v]}</Tag>,
    },
    { title: '销售日期', dataIndex: 'saleDate', width: 110 },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
    { title: '开单人', dataIndex: 'creatorName', width: 90 },
    {
      title: '操作',
      key: 'actions',
      width: 170,
      fixed: 'right',
      render: (_: unknown, row) => (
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
      ),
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

      <FillTable
        tableKey="sale.list"
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1200 }}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <SalesDetailDrawer detailId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}
