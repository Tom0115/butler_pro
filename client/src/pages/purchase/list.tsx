import { useState } from 'react';
import { App, Button, Input, Popconfirm, Space, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import dayjs from 'dayjs';
import {
  PURCHASE_ORDER_STATUS_NAMES,
  PURCHASE_PAYMENT_STATUS_COLOR,
  PURCHASE_PAYMENT_STATUS_NAMES,
  type PurchaseOrderDto,
  type PurchaseOrderStatus,
} from '@butler/api-contracts';
import { purchaseApi } from '../../api/purchase';
import { FillTable } from '../../components/fill-table';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';
import { useQuickCreateParam } from '../../hooks/use-quick-create';
import { useConfirmWithReason } from '../../hooks/use-confirm-with-reason';
import { usePermission } from '../../hooks/use-permission';
import { money } from '../../utils/format';
import { PURCHASE_STATUS_COLOR, PURCHASE_TAB_ITEMS } from './constants';
import { PurchaseDetailDrawer } from './purchase-detail-drawer';
import { DirectInboundModal } from './direct-inbound-modal';

/** 列表行 = 完整 DTO 去掉 receipts（仅详情返回） */
type ListRow = Omit<PurchaseOrderDto, 'receipts'>;

/** 采购单列表（3.2：在途/部分/已入库页签 + 货到了 + 超期标黄） */
export default function PurchaseListPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { has } = usePermission();
  const confirmWithReason = useConfirmWithReason();
  const canManage = has('purchase.manage');
  const canVoid = has('sale.void');
  const canDirectInbound = has('purchase.manage') && has('inventory.adjust'); // 免单直入 = 仅管理员

  const [status, setStatus] = useState<PurchaseOrderStatus | undefined>();
  const [keyword, setKeyword] = useState('');
  const [detailId, setDetailId] = useState<number | null>(null);
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();

  // 免单直入弹窗
  const [directOpen, setDirectOpen] = useState(false);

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

  // 菜单"新增采购单"快捷入口
  useQuickCreateParam(() => navigate('/purchase/create'));

  const cancelMut = useMutation({
    mutationFn: (args: { id: number; cancelReason: string }) => purchaseApi.purchaseCancel(args),
    onSuccess: () => {
      message.success('已取消');
      queryClient.invalidateQueries({ queryKey: ['purchase'] });
    },
  });

  function onCancel(id: number) {
    confirmWithReason({
      title: '取消采购单',
      placeholder: '请填写取消原因（必填）',
      okText: '确认取消',
      emptyMessage: '请填写取消原因',
      onConfirm: (reason) =>
        new Promise<void>((resolve) => {
          cancelMut.mutate({ id, cancelReason: reason }, { onSuccess: () => resolve() });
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
        <Tag color={PURCHASE_STATUS_COLOR[v]}>{PURCHASE_ORDER_STATUS_NAMES[v]}</Tag>
      ),
    },
    {
      title: '付款状态',
      dataIndex: 'paymentStatus',
      width: 100,
      render: (v: string, row) => (
        <Tag color={PURCHASE_PAYMENT_STATUS_COLOR[v] ?? 'default'}>
          {PURCHASE_PAYMENT_STATUS_NAMES[v] ?? v}
          {row.paidAmount ? ` ${money(row.paidAmount)}` : ''}
        </Tag>
      ),
    },
    { title: '单据日期', dataIndex: 'orderDate', width: 110 },
    {
      title: '预计到货',
      dataIndex: 'expectedArrivalDate',
      width: 110,
      render: (v: string | null, row) => {
        const active = row.status === 'in_transit' || row.status === 'partial';
        const today = dayjs().format('YYYY-MM-DD');
        const sevenDaysAgo = dayjs().subtract(7, 'day').format('YYYY-MM-DD');
        // 在途提醒（3.2）：填了预计到货日期已过 → 超期；未填 → 下单超 7 天默认提醒
        const overdue = active && ((v != null && v < today) || (v == null && row.orderDate < sevenDaysAgo));
        return (
          <span style={overdue ? { color: '#d48806', fontWeight: 600 } : undefined}>
            {v ?? '—'}
            {overdue ? (v != null ? '（已超期）' : '（超7天未到）') : ''}
          </span>
        );
      },
    },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
    { title: '开单人', dataIndex: 'creatorName', width: 90 },
    {
      title: '操作',
      key: 'actions',
      width: 230,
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
          <Button type="link" size="small" onClick={() => navigate(`/purchase/print/${row.id}`)}>
            打印
          </Button>
          <Button type="link" size="small" onClick={() => setDetailId(row.id)}>
            详情
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="fill-page">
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
          <>
            <Button icon={<ThunderboltOutlined />} onClick={() => setDirectOpen(true)} disabled={!canDirectInbound}>
              免单直入
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/purchase/create')}>
              新增采购单
            </Button>
          </>
        )}
      </Space>

      <Tabs
        activeKey={status ?? 'all'}
        items={PURCHASE_TAB_ITEMS}
        onChange={(k) => {
          setStatus(k === 'all' ? undefined : (k as PurchaseOrderStatus));
          setPage(1);
        }}
      />

      <FillTable
        tableKey="purchase.list"
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1200 }}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <DirectInboundModal open={directOpen} onClose={() => setDirectOpen(false)} />
      <PurchaseDetailDrawer detailId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}
