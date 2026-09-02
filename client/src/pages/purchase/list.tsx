import { useEffect, useState } from 'react';
import {
  App,
  Button,
  Descriptions,
  Drawer,
  Input,
  Popconfirm,
  Modal,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import {
  PURCHASE_ORDER_STATUS_NAMES,
  type PurchaseOrderDto,
  type PurchaseOrderStatus,
} from '@butler/api-contracts';
import { purchaseApi } from '../../api/purchase';
import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import { usePermission } from '../../hooks/usePermission';

/** 状态标签色 */
const STATUS_COLOR: Record<PurchaseOrderStatus, string> = {
  in_transit: 'blue',
  partial: 'orange',
  completed: 'green',
  cancelled: 'default',
};

const TAB_ITEMS = [
  { key: 'all', label: '全部' },
  { key: 'in_transit', label: '在途' },
  { key: 'partial', label: '部分入库' },
  { key: 'completed', label: '已入库' },
  { key: 'cancelled', label: '已取消' },
];

/** 列表行 = 完整 DTO 去掉 receipts（仅详情返回） */
type ListRow = Omit<PurchaseOrderDto, 'receipts'>;

/** 采购单列表（3.2：在途/部分/已入库页签 + 货到了 + 超期标黄） */
export default function PurchaseListPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { has } = usePermission();
  const canManage = has('purchase.manage');
  const canVoid = has('sale.void');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState<PurchaseOrderStatus | undefined>();
  const [keyword, setKeyword] = useState('');
  const [detailId, setDetailId] = useState<number | null>(null);
  const debouncedKeyword = useDebounced(keyword);

  const listQuery = useQuery({
    queryKey: ['purchase', 'list', { page, pageSize, status, keyword: debouncedKeyword }],
    queryFn: () =>
      purchaseApi.purchaseList({
        page,
        pageSize,
        status,
        keyword: debouncedKeyword || undefined,
      }),
    placeholderData: (prev) => prev,
  });

  const detailQuery = useQuery({
    queryKey: ['purchase', 'detail', detailId],
    queryFn: () => purchaseApi.purchaseDetail({ id: detailId! }),
    enabled: detailId != null,
  });

  // 菜单"新增采购单"快捷入口
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setSearchParams({}, { replace: true });
      navigate('/purchase/create');
    }
  }, []);

  const cancelMut = useMutation({
    mutationFn: (args: { id: number; cancelReason: string }) => purchaseApi.purchaseCancel(args),
    onSuccess: () => {
      message.success('已取消');
      queryClient.invalidateQueries({ queryKey: ['purchase'] });
    },
  });

  function onCancel(id: number) {
    let reason = '';
    Modal.confirm({
      title: '取消采购单',
      content: (
        <Input.TextArea
          placeholder="请填写取消原因（必填）"
          maxLength={200}
          rows={3}
          onChange={(e) => {
            reason = e.target.value;
          }}
        />
      ),
      okText: '确认取消',
      cancelText: '返回',
      onOk: () =>
        new Promise<void>((resolve, reject) => {
          if (!reason.trim()) {
            message.error('请填写取消原因');
            reject(new Error('reason required'));
            return;
          }
          cancelMut.mutate({ id, cancelReason: reason.trim() }, { onSuccess: () => resolve() });
        }),
    });
  }

  const columns: ColumnsType<ListRow> = [
    {
      title: '单号',
      dataIndex: 'orderNo',
      width: 170,
      render: (v, row) => (
        <Button type="link" size="small" style={{ paddingLeft: 0 }} onClick={() => setDetailId(row.id)}>
          {v}
        </Button>
      ),
    },
    { title: '供应商', dataIndex: 'supplierName', width: 160, ellipsis: true },
    { title: '金额', dataIndex: 'totalAmount', width: 110, render: money },
    { title: '运费', dataIndex: 'freight', width: 90, render: money },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (v: PurchaseOrderStatus) => (
        <Tag color={STATUS_COLOR[v]}>{PURCHASE_ORDER_STATUS_NAMES[v]}</Tag>
      ),
    },
    { title: '单据日期', dataIndex: 'orderDate', width: 110 },
    {
      title: '预计到货',
      dataIndex: 'expectedArrivalDate',
      width: 110,
      render: (v: string | null, row) => {
        if (!v) return '—';
        // 在途且已过预计到货日 → 标黄提醒（3.2 在途提醒）
        const overdue =
          (row.status === 'in_transit' || row.status === 'partial') && v < new Date().toISOString().slice(0, 10);
        return (
          <span style={overdue ? { color: '#d48806', fontWeight: 600 } : undefined}>
            {v}
            {overdue ? ' ⚠已超期' : ''}
          </span>
        );
      },
    },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
    { title: '开单人', dataIndex: 'creatorName', width: 90 },
    {
      title: '操作',
      key: 'actions',
      width: 190,
      fixed: 'right',
      render: (_: unknown, row) => (
        <Space size={0}>
          {row.canConfirm && canManage && (
            <Button type="link" size="small" onClick={() => navigate(`/purchase/${row.id}/confirm`)}>
              货到了
            </Button>
          )}
          {row.canEdit && canManage && (
            <Button type="link" size="small" onClick={() => navigate(`/purchase/edit/${row.id}`)}>
              编辑
            </Button>
          )}
          {row.canCancel && canVoid && (
            <Popconfirm
              title="取消后将进入已取消页签，确认？"
              onConfirm={() => onCancel(row.id)}
              disabled={!canVoid}
            >
              <Button type="link" size="small" danger disabled={!canVoid}>
                取消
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
      <Typography.Title level={4}>采购单</Typography.Title>
      <Space style={{ marginBottom: 12 }} wrap>
        <Input.Search
          placeholder="单号 / 供应商"
          style={{ width: 220 }}
          allowClear
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canManage && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/purchase/create')}>
            新增采购单
          </Button>
        )}
      </Space>

      <Tabs
        activeKey={status ?? 'all'}
        items={TAB_ITEMS}
        onChange={(k) => {
          setStatus(k === 'all' ? undefined : (k as PurchaseOrderStatus));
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
        title={detailQuery.data ? `采购单 ${detailQuery.data.orderNo}` : '采购单详情'}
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
                { key: 's', label: '供应商', children: detailQuery.data.supplierName },
                {
                  key: 'st',
                  label: '状态',
                  children: (
                    <Tag color={STATUS_COLOR[detailQuery.data.status]}>
                      {PURCHASE_ORDER_STATUS_NAMES[detailQuery.data.status]}
                    </Tag>
                  ),
                },
                { key: 'd', label: '单据日期', children: detailQuery.data.orderDate },
                { key: 'e', label: '预计到货', children: detailQuery.data.expectedArrivalDate ?? '—' },
                { key: 't', label: '金额', children: money(detailQuery.data.totalAmount) },
                { key: 'f', label: '运费', children: money(detailQuery.data.freight) },
                { key: 'l', label: '物流单号', children: detailQuery.data.logisticsNo ?? '—' },
                { key: 'c', label: '开单人', children: detailQuery.data.creatorName },
                { key: 'r', label: '备注', children: detailQuery.data.remark ?? '—', span: 2 },
                ...(detailQuery.data.cancelReason
                  ? [{ key: 'cr', label: '取消原因', children: detailQuery.data.cancelReason, span: 2 }]
                  : []),
              ]}
            />
            <Typography.Title level={5} style={{ marginTop: 16 }}>
              明细
            </Typography.Title>
            <Table<PurchaseOrderDto['items'][number]>
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={detailQuery.data.items}
              columns={[
                { title: '商品', dataIndex: 'productName', ellipsis: true },
                { title: '编码', dataIndex: 'productCode', width: 70 },
                {
                  title: '订购/已收',
                  key: 'qty',
                  width: 110,
                  render: (_v, r) => `${r.orderedQty} / ${r.receivedQty}`,
                },
                { title: '单价', dataIndex: 'unitPrice', width: 90, render: money },
                { title: '金额', dataIndex: 'amount', width: 100, render: money },
              ]}
            />
            {detailQuery.data.receipts.length > 0 && (
              <>
                <Typography.Title level={5} style={{ marginTop: 16 }}>
                  入库批次
                </Typography.Title>
                {detailQuery.data.receipts.map((rc) => (
                  <div key={rc.id} style={{ marginBottom: 12 }}>
                    <Typography.Text strong>
                      {rc.receiptNo}
                    </Typography.Text>
                    <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
                      {rc.createdAt} · {rc.operatorName} · 合计 {money(rc.totalAmount)}（运费 {money(rc.freight)}）
                    </Typography.Text>
                    <Table
                      rowKey={(r) => `${rc.id}-${r.productId}`}
                      size="small"
                      pagination={false}
                      style={{ marginTop: 4 }}
                      dataSource={rc.items}
                      columns={[
                        { title: '商品', dataIndex: 'productName', ellipsis: true },
                        { title: '数量', dataIndex: 'qty', width: 80 },
                        { title: '单价', dataIndex: 'unitPrice', width: 90, render: money },
                        { title: '金额', dataIndex: 'amount', width: 100, render: money },
                      ]}
                    />
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </Drawer>
    </div>
  );
}
