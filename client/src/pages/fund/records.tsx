import { useState } from 'react';
import { App, Button, DatePicker, Input, Popconfirm, Select, Space, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Dayjs } from 'dayjs';
import { PAYMENT_METHOD_NAMES, type PaymentRecordDto } from '@butler/api-contracts';
import { fundApi } from '../../api/fund';
import { FillTable } from '../../components/fill-table';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';
import { usePermission } from '../../hooks/use-permission';
import { money } from '../../utils/format';
import { PaymentEditModal, type PaymentEditTarget } from './payment-edit-modal';

/**
 * 收付款记录（3.5）：登记收款（SK）/付款（FK），可改可删（删除仅管理员）。
 * 任何变更后服务端 FIFO 重算该往来方全部单据付款状态（E5）。
 * 按类型/业务日期范围筛选，汇总（笔数/金额/按支付方式）与列表同口径（3.5）。
 */

type PayType = 'receipt' | 'payment';

export default function FundRecordsPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canPay = has('fund.pay');
  const canVoid = has('sale.void');

  const [type, setType] = useState<PayType | undefined>();
  const [keyword, setKeyword] = useState('');
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();

  const startDate = range?.[0] ? range[0].format('YYYY-MM-DD') : null;
  const endDate = range?.[1] ? range[1].format('YYYY-MM-DD') : null;

  const listQuery = useQuery({
    queryKey: ['fund', 'payment', 'list', { page, pageSize, type, keyword: debouncedKeyword, startDate, endDate }],
    queryFn: () =>
      fundApi.paymentList({ page, pageSize, type, keyword: debouncedKeyword || undefined, startDate, endDate }),
    placeholderData: (prev) => prev,
  });

  const [editing, setEditing] = useState<PaymentEditTarget | null>(null);
  const [creating, setCreating] = useState(false);
  const editingRow =
    editing != null ? (listQuery.data?.list.find((r) => r.id === editing.id) ?? null) : null;

  const deleteMut = useMutation({
    mutationFn: (id: number) => fundApi.paymentDelete({ id }),
    onSuccess: () => {
      message.success('已删除（余额已重算）');
      queryClient.invalidateQueries({ queryKey: ['fund'] });
    },
  });

  const columns: ColumnsType<PaymentRecordDto> = [
    { title: '单号', dataIndex: 'paymentNo', width: 160 },
    {
      title: '类型',
      dataIndex: 'type',
      width: 80,
      render: (v: PayType) => (v === 'receipt' ? <Tag color="green">收款</Tag> : <Tag color="orange">付款</Tag>),
    },
    {
      title: '客户/供应商',
      key: 'party',
      ellipsis: true,
      render: (_v, r) => r.customerName ?? r.supplierName ?? '—',
    },
    { title: '金额', dataIndex: 'amount', width: 110, render: money },
    { title: '方式', dataIndex: 'paymentMethod', width: 90, render: (v: PaymentRecordDto['paymentMethod']) => PAYMENT_METHOD_NAMES[v] },
    { title: '业务日期', dataIndex: 'bizDate', width: 110 },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
    { title: '经办人', dataIndex: 'creatorName', width: 90 },
    ...(canPay
      ? [
          {
            title: '操作',
            key: 'actions',
            width: 130,
            render: (_: unknown, record: PaymentRecordDto) => (
              <>
                <Button type="link" size="small" onClick={() => setEditing({ id: record.id, updatedAt: record.updatedAt })}>
                  编辑
                </Button>
                {canVoid && (
                  <Popconfirm
                    title="删除后相关单据收款状态将重算，确认？"
                    onConfirm={() => deleteMut.mutate(record.id)}
                  >
                    <Button type="link" size="small" danger>
                      删除
                    </Button>
                  </Popconfirm>
                )}
              </>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>收付款记录</Typography.Title>
      <Space style={{ marginBottom: 12 }} wrap>
        <Select
          placeholder="类型"
          style={{ width: 110 }}
          allowClear
          value={type}
          options={[
            { value: 'receipt', label: '收款' },
            { value: 'payment', label: '付款' },
          ]}
          onChange={(v) => {
            setType(v);
            setPage(1);
          }}
        />
        <Input.Search
          placeholder="单号 / 客户 / 供应商"
          style={{ width: 220 }}
          allowClear
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
        />
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => {
            setRange(v);
            setPage(1);
          }}
          allowClear
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canPay && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
            登记收付款
          </Button>
        )}
      </Space>

      {listQuery.data?.summary && (
        <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
          共 <Typography.Text strong>{listQuery.data.summary.totalCount}</Typography.Text> 笔，合计{' '}
          <Typography.Text strong>{money(listQuery.data.summary.totalAmount)}</Typography.Text>
          {listQuery.data.summary.byMethod.map((m) => (
            <Tag key={m.paymentMethod} style={{ marginLeft: 8 }}>
              {PAYMENT_METHOD_NAMES[m.paymentMethod as keyof typeof PAYMENT_METHOD_NAMES] ?? m.paymentMethod}{' '}
              {m.count} 笔 {money(m.amount)}
            </Tag>
          ))}
        </Typography.Paragraph>
      )}

      <FillTable
        tableKey="fund.records"
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1000 }}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      {(creating || editing != null) && (
        <PaymentEditModal
          creating={creating}
          editing={editing}
          initial={editingRow}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
