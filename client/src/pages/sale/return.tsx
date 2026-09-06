import { useState } from 'react';
import { App, Button, Input, Tag, Typography } from 'antd';
import type { ICellRendererParams, ValueFormatterParams } from 'ag-grid-community';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PAYMENT_METHOD_NAMES, type SaleReturnDto } from '@butler/api-contracts';
import { saleReturnApi } from '../../api/sales';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';
import { useConfirmWithReason } from '../../hooks/use-confirm-with-reason';
import { usePermission } from '../../hooks/use-permission';
import { money } from '../../utils/format';
import { cmpMoney } from '../../utils/money';
import { SaleReturnCreateModal } from './return-create-modal';

/**
 * 销售退换货（3.3 / D6）：列表 + 新建弹窗（见 return-create-modal.tsx）。
 * 作废（管理员）：库存回滚。
 */
export default function SaleReturnPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const confirmWithReason = useConfirmWithReason();
  const { has } = usePermission();
  const canVoid = has('sale.void');
  const canPos = has('sale.pos');

  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();

  const listQuery = useQuery({
    queryKey: ['sale', 'return', 'list', { page, pageSize, keyword: debouncedKeyword }],
    queryFn: () => saleReturnApi.saleReturnList({ page, pageSize, keyword: debouncedKeyword || undefined }),
    placeholderData: (prev) => prev,
  });

  const [open, setOpen] = useState(false);

  const cancelMut = useMutation({
    mutationFn: (id: number) => saleReturnApi.saleReturnCancel({ id, cancelReason: '作废退货' }),
    onSuccess: () => {
      message.success('已作废（库存已回滚）');
      queryClient.invalidateQueries({ queryKey: ['sale'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  const columns: AgTableColumn<SaleReturnDto>[] = [
    { field: 'returnNo', headerName: '退货单号', width: 150 },
    {
      field: 'type',
      headerName: '类型',
      width: 70,
      cellRenderer: (p: ICellRendererParams<SaleReturnDto, SaleReturnDto['type']>) =>
        p.value === 'exchange' ? <Tag color="blue">换货</Tag> : <Tag color="red">退货</Tag>,
    },
    {
      field: 'customerName',
      headerName: '客户',
      width: 130,
      tooltipField: 'customerName',
      valueFormatter: (p) => p.value ?? '散客',
    },
    { field: 'salesOrderNo', headerName: '原销售单', width: 150, valueFormatter: (p) => p.value ?? '—' },
    { field: 'returnAmount', headerName: '退回金额', width: 100, valueFormatter: (p) => money(p.value) },
    { field: 'exchangeAmount', headerName: '换出金额', width: 100, valueFormatter: (p) => money(p.value) },
    {
      field: 'diffAmount',
      headerName: '差价',
      width: 90,
      cellRenderer: (p: ICellRendererParams<SaleReturnDto, string>) => (
        <Typography.Text type={cmpMoney(p.value, '0') > 0 ? 'warning' : cmpMoney(p.value, '0') < 0 ? 'success' : undefined}>
          {money(p.value)}
        </Typography.Text>
      ),
    },
    {
      field: 'refundMethod',
      headerName: '结算',
      width: 130,
      valueFormatter: (p: ValueFormatterParams<SaleReturnDto, SaleReturnDto['refundMethod']>) =>
        p.data
          ? `${PAYMENT_METHOD_NAMES[p.data.refundMethod]}（${
              cmpMoney(p.data.diffAmount, '0') > 0
                ? '补收'
                : cmpMoney(p.data.diffAmount, '0') < 0
                  ? p.data.refundMethod === 'credit'
                    ? '冲减应收'
                    : '退款'
                  : '—'
            }）`
          : '',
    },
    {
      field: 'status',
      headerName: '状态',
      width: 80,
      cellRenderer: (p: ICellRendererParams<SaleReturnDto, SaleReturnDto['status']>) =>
        p.value === 'completed' ? <Tag color="green">已确认</Tag> : <Tag>已作废</Tag>,
    },
    { field: 'createdAt', headerName: '时间', width: 160 },
    {
      colId: 'print',
      headerName: '操作',
      width: 80,
      pinned: 'right',
      cellRenderer: (p: ICellRendererParams<SaleReturnDto>) => (
        <Button
          type="link"
          size="small"
          onClick={() => p.data && window.open(`/sale/return/print/${p.data.id}`, '_blank')}
        >
          打印
        </Button>
      ),
    },
    ...(canVoid
      ? [
          {
            colId: 'voidActions',
            headerName: '作废',
            width: 80,
            pinned: 'right' as const,
            cellRenderer: (p: ICellRendererParams<SaleReturnDto>) => {
              const record = p.data;
              if (!record) return null;
              return record.canCancel ? (
                <Button
                  type="link"
                  size="small"
                  danger
                  onClick={() =>
                    confirmWithReason({
                      title: '作废退换货单',
                      placeholder: '作废原因（必填）',
                      okText: '确认作废',
                      emptyMessage: '请填写作废原因',
                      rows: 2,
                      onConfirm: () =>
                        new Promise<void>((resolve) => {
                          cancelMut.mutate(record.id, { onSuccess: () => resolve() });
                        }),
                    })
                  }
                >
                  作废
                </Button>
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
      <Typography.Title level={4}>销售退换货</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <Input.Search
          placeholder="退货单号 / 客户"
          style={{ width: 220 }}
          allowClear
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canPos && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            新增退换货
          </Button>
        )}
      </div>

      <AgTable
        rowKey="id"
        persistenceKey="sale.return"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <SaleReturnCreateModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
