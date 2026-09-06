import { useState } from 'react';
import { App, Button, Input, Popconfirm, Space, Tabs, Tag, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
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
import { AgTable, type AgTableColumn } from '../../components/ag-table';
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

  const columns: AgTableColumn<ListRow>[] = [
    {
      field: 'orderNo',
      headerName: '单号',
      width: 170,
      cellRenderer: (p: ICellRendererParams<ListRow, string>) => (
        <Button type="link" size="small" style={{ paddingLeft: 0 }} onClick={() => p.data && setDetailId(p.data.id)}>
          {p.value}
        </Button>
      ),
    },
    { field: 'supplierName', headerName: '供应商', width: 160, tooltipField: 'supplierName' },
    { field: 'totalAmount', headerName: '金额', width: 110, valueFormatter: (p) => money(p.value) },
    { field: 'freight', headerName: '运费', width: 90, valueFormatter: (p) => money(p.value) },
    {
      field: 'status',
      headerName: '状态',
      width: 100,
      cellRenderer: (p: ICellRendererParams<ListRow, PurchaseOrderStatus>) =>
        p.value == null ? null : (
          <Tag color={PURCHASE_STATUS_COLOR[p.value]}>{PURCHASE_ORDER_STATUS_NAMES[p.value]}</Tag>
        ),
    },
    {
      field: 'paymentStatus',
      headerName: '付款状态',
      width: 130,
      cellRenderer: (p: ICellRendererParams<ListRow, string>) =>
        p.data && p.value != null ? (
          <Tag color={PURCHASE_PAYMENT_STATUS_COLOR[p.value] ?? 'default'}>
            {PURCHASE_PAYMENT_STATUS_NAMES[p.value] ?? p.value}
            {p.data.paidAmount ? ` ${money(p.data.paidAmount)}` : ''}
          </Tag>
        ) : null,
    },
    { field: 'orderDate', headerName: '单据日期', width: 110 },
    {
      field: 'expectedArrivalDate',
      headerName: '预计到货',
      width: 130,
      cellRenderer: (p: ICellRendererParams<ListRow, string | null>) => {
        const row = p.data;
        if (!row) return null;
        const v = p.value;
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
      width: 230,
      pinned: 'right',
      cellRenderer: (p: ICellRendererParams<ListRow>) => {
        const row = p.data;
        if (!row) return null;
        return (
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
        );
      },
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

      <AgTable
        rowKey="id"
        persistenceKey="purchase.list"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <DirectInboundModal open={directOpen} onClose={() => setDirectOpen(false)} />
      <PurchaseDetailDrawer detailId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}
