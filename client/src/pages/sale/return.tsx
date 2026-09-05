import { useState } from 'react';
import { App, Button, Input, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PAYMENT_METHOD_NAMES, type SaleReturnDto } from '@butler/api-contracts';
import { saleReturnApi } from '../../api/sales';
import { FillTable } from '../../components/fill-table';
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

  const columns: ColumnsType<SaleReturnDto> = [
    { title: '退货单号', dataIndex: 'returnNo', width: 150 },
    {
      title: '类型',
      dataIndex: 'type',
      width: 70,
      render: (v: SaleReturnDto['type']) => (v === 'exchange' ? <Tag color="blue">换货</Tag> : <Tag color="red">退货</Tag>),
    },
    { title: '客户', dataIndex: 'customerName', width: 130, ellipsis: true, render: (v) => v ?? '散客' },
    { title: '原销售单', dataIndex: 'salesOrderNo', width: 150, render: (v) => v ?? '—' },
    { title: '退回金额', dataIndex: 'returnAmount', width: 100, render: money },
    { title: '换出金额', dataIndex: 'exchangeAmount', width: 100, render: money },
    {
      title: '差价',
      dataIndex: 'diffAmount',
      width: 90,
      render: (v: string) => (
        <Typography.Text type={cmpMoney(v, '0') > 0 ? 'warning' : cmpMoney(v, '0') < 0 ? 'success' : undefined}>{money(v)}</Typography.Text>
      ),
    },
    {
      title: '结算',
      dataIndex: 'refundMethod',
      width: 130,
      render: (v: SaleReturnDto['refundMethod'], row) =>
        `${PAYMENT_METHOD_NAMES[v]}（${cmpMoney(row.diffAmount, '0') > 0 ? '补收' : cmpMoney(row.diffAmount, '0') < 0 ? (v === 'credit' ? '冲减应收' : '退款') : '—'}）`,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      render: (v: SaleReturnDto['status']) => (v === 'completed' ? <Tag color="green">已确认</Tag> : <Tag>已作废</Tag>),
    },
    { title: '时间', dataIndex: 'createdAt', width: 160 },
    {
      title: '操作',
      key: 'actions',
      width: 80,
      render: (_: unknown, record: SaleReturnDto) => (
        <Button
          type="link"
          size="small"
          onClick={() => window.open(`/sale/return/print/${record.id}`, '_blank')}
        >
          打印
        </Button>
      ),
    },
    ...(canVoid
      ? [
          {
            title: '操作',
            key: 'actions',
            width: 80,
            render: (_: unknown, record: SaleReturnDto) =>
              record.canCancel ? (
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
              ),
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

      <FillTable
        tableKey="sale.return"
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1150 }}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <SaleReturnCreateModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
