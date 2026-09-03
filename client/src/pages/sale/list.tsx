import { useEffect, useState } from 'react';
import {
  App,
  Button,
  Descriptions,
  Drawer,
  Input,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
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
import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import { usePermission } from '../../hooks/usePermission';

const STATUS_COLOR: Record<SalesOrderStatus, string> = {
  pending: 'orange',
  completed: 'green',
  cancelled: 'default',
};

const TAB_ITEMS = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '待出库' },
  { key: 'completed', label: '已出库' },
  { key: 'cancelled', label: '已作废' },
];

/** 销售单列表（3.3）：待出库可【执行出库】；作废仅管理员 */
export default function SalesListPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { has } = usePermission();
  const canVoid = has('sale.void');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState<SalesOrderStatus | undefined>();
  const [keyword, setKeyword] = useState('');
  const [detailId, setDetailId] = useState<number | null>(null);
  const debouncedKeyword = useDebounced(keyword);

  const listQuery = useQuery({
    queryKey: ['sale', 'list', { page, pageSize, status, keyword: debouncedKeyword }],
    queryFn: () => salesApi.salesList({ page, pageSize, status, keyword: debouncedKeyword || undefined }),
    placeholderData: (prev) => prev,
  });

  const detailQuery = useQuery({
    queryKey: ['sale', 'detail', detailId],
    queryFn: () => salesApi.salesDetail({ id: detailId! }),
    enabled: detailId != null,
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
    let reason = '';
    Modal.confirm({
      title: '作废销售单',
      content: (
        <Input.TextArea
          placeholder="请填写作废原因（必填）"
          maxLength={200}
          rows={3}
          onChange={(e) => {
            reason = e.target.value;
          }}
        />
      ),
      okText: '确认作废',
      cancelText: '返回',
      onOk: () =>
        new Promise<void>((resolve, reject) => {
          if (!reason.trim()) {
            message.error('请填写作废原因');
            reject(new Error('reason required'));
            return;
          }
          cancelMut.mutate({ id, cancelReason: reason.trim() }, { onSuccess: () => resolve() });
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
      render: (v: SalesOrderStatus) => <Tag color={STATUS_COLOR[v]}>{SALES_ORDER_STATUS_NAMES[v]}</Tag>,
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
    <div>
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
        items={TAB_ITEMS}
        onChange={(k) => {
          setStatus(k === 'all' ? undefined : (k as SalesOrderStatus));
          setPage(1);
        }}
      />

      <Table
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1200 }}
        pagination={{
          current: page,
          pageSize,
          total: listQuery.data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
      />

      <Drawer
        title={detailQuery.data ? `销售单 ${detailQuery.data.orderNo}` : '销售单详情'}
        width={720}
        open={detailId != null}
        onClose={() => setDetailId(null)}
      >
        {detailQuery.data && (
          <>
            <Descriptions
              size="small"
              column={2}
              items={[
                {
                  key: 'c',
                  label: '客户',
                  children: detailQuery.data.customerName ?? '散客',
                },
                {
                  key: 'st',
                  label: '状态',
                  children: (
                    <Tag color={STATUS_COLOR[detailQuery.data.status]}>
                      {SALES_ORDER_STATUS_NAMES[detailQuery.data.status]}
                    </Tag>
                  ),
                },
                { key: 'd', label: '销售日期', children: detailQuery.data.saleDate },
                { key: 't', label: '金额', children: money(detailQuery.data.totalAmount) },
                { key: 'p', label: '已收', children: money(detailQuery.data.paidAmount) },
                {
                  key: 'pm',
                  label: '支付方式',
                  children: PAYMENT_METHOD_NAMES[detailQuery.data.paymentMethod],
                },
                { key: 'o', label: '开单人', children: detailQuery.data.creatorName },
                { key: 'r', label: '备注', children: detailQuery.data.remark ?? '—', span: 2 },
                ...(detailQuery.data.cancelReason
                  ? [{ key: 'cr', label: '作废原因', children: detailQuery.data.cancelReason, span: 2 }]
                  : []),
              ]}
            />
            <Typography.Title level={5} style={{ marginTop: 16 }}>
              明细
            </Typography.Title>
            <Table<NonNullable<SalesOrderDto['items']>[number]>
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={detailQuery.data.items}
              columns={[
                { title: '商品', dataIndex: 'productName', ellipsis: true },
                { title: '数量', dataIndex: 'qty', width: 80 },
                { title: '成交价', dataIndex: 'unitPrice', width: 90, render: money },
                { title: '折扣', dataIndex: 'discountRate', width: 70, render: (v) => `${v}%` },
                { title: '金额', dataIndex: 'amount', width: 100, render: money },
              ]}
            />
          </>
        )}
      </Drawer>
    </div>
  );
}
