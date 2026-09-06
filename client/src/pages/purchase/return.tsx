import { useState } from 'react';
import { App, Button, Input, Popconfirm, Tag, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PurchaseReturnDto } from '@butler/api-contracts';
import { purchaseReturnApi } from '../../api/purchase';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';
import { usePermission } from '../../hooks/use-permission';
import { money } from '../../utils/format';
import { PurchaseReturnCreateModal } from './return-create-modal';

/**
 * 采购退货（3.2 / A7）：列表 + 新建弹窗。
 * 确认即生效：库存减少（按当前均价扣成本，不重算均价）；应付冲减由流水推导体现。
 * 作废（管理员）：库存反向回滚。
 */
export default function PurchaseReturnPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('purchase.manage');
  const canVoid = has('sale.void');

  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();

  const listQuery = useQuery({
    queryKey: ['purchase', 'return', 'list', { page, pageSize, keyword: debouncedKeyword }],
    queryFn: () =>
      purchaseReturnApi.purchaseReturnList({ page, pageSize, keyword: debouncedKeyword || undefined }),
    placeholderData: (prev) => prev,
  });

  // 新建弹窗
  const [open, setOpen] = useState(false);

  const cancelMut = useMutation({
    mutationFn: (id: number) => purchaseReturnApi.purchaseReturnCancel({ id }),
    onSuccess: () => {
      message.success('已作废（库存已回滚）');
      queryClient.invalidateQueries({ queryKey: ['purchase'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  const columns: AgTableColumn<PurchaseReturnDto>[] = [
    { field: 'returnNo', headerName: '退货单号', width: 160 },
    { field: 'supplierName', headerName: '供应商', width: 160, tooltipField: 'supplierName' },
    {
      field: 'purchaseOrderNo',
      headerName: '关联采购单',
      width: 150,
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'totalAmount', headerName: '金额', width: 110, valueFormatter: (p) => money(p.value) },
    {
      field: 'status',
      headerName: '状态',
      width: 90,
      cellRenderer: (p: ICellRendererParams<PurchaseReturnDto, PurchaseReturnDto['status']>) =>
        p.value === 'completed' ? <Tag color="red">已退货</Tag> : <Tag>已作废</Tag>,
    },
    {
      field: 'remark',
      headerName: '备注',
      flex: 1,
      minWidth: 120,
      tooltipField: 'remark',
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'creatorName', headerName: '经办人', width: 90 },
    { field: 'createdAt', headerName: '时间', width: 160 },
    ...(canVoid
      ? [
          {
            colId: 'actions',
            headerName: '操作',
            width: 90,
            pinned: 'right' as const,
            cellRenderer: (p: ICellRendererParams<PurchaseReturnDto>) => {
              const record = p.data;
              if (!record) return null;
              return record.canCancel ? (
                <Popconfirm
                  title="作废将回滚库存，确认？"
                  onConfirm={() => cancelMut.mutate(record.id)}
                >
                  <Button type="link" size="small" danger>
                    作废
                  </Button>
                </Popconfirm>
              ) : (
                <Typography.Text type="secondary">已作废</Typography.Text>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>采购退货</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <Input.Search
          placeholder="退货单号 / 供应商"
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
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            新增退货
          </Button>
        )}
      </div>

      <AgTable
        rowKey="id"
        persistenceKey="purchase.return"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <PurchaseReturnCreateModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
