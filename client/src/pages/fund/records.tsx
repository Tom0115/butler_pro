import { useEffect, useState } from 'react';
import {
  App,
  Button,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  PAYMENT_METHOD_NAMES,
  type PaymentRecordDto,
  type PaymentRecordDto as _PR,
} from '@butler/api-contracts';
import { fundApi } from '../../api/fund';
import { partnerApi } from '../../api/product';
import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import { usePermission } from '../../hooks/usePermission';

/**
 * 收付款记录（3.5）：登记收款（SK）/付款（FK），可改可删（删除仅管理员）。
 * 任何变更后服务端 FIFO 重算该往来方全部单据付款状态（E5）。
 */

type PayType = 'receipt' | 'payment';

interface FormValues {
  type: PayType;
  customerId?: number | null;
  supplierId?: number | null;
  amount: string;
  paymentMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
  bizDate: ReturnType<typeof dayjs>;
  remark?: string;
}

export default function FundRecordsPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canPay = has('fund.pay');
  const canVoid = has('sale.void');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [type, setType] = useState<PayType | undefined>();
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);

  const listQuery = useQuery({
    queryKey: ['fund', 'payment', 'list', { page, pageSize, type, keyword: debouncedKeyword }],
    queryFn: () =>
      fundApi.paymentList({ page, pageSize, type, keyword: debouncedKeyword || undefined }),
    placeholderData: (prev) => prev,
  });

  const [editing, setEditing] = useState<{ id: number; updatedAt: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [form] = Form.useForm<FormValues>();

  const supplierQuery = useQuery({
    queryKey: ['partner', 'supplier', 'fund-options'],
    queryFn: () => partnerApi.supplierList({ page: 1, pageSize: 100 }),
    enabled: creating || editing != null,
  });
  const customerQuery = useQuery({
    queryKey: ['partner', 'customer', 'fund-options'],
    queryFn: () => partnerApi.customerList({ page: 1, pageSize: 100 }),
    enabled: creating || editing != null,
  });

  useEffect(() => {
    if (editing) {
      const row = listQuery.data?.list.find((r) => r.id === editing.id);
      if (row) {
        form.setFieldsValue({
          type: row.type,
          customerId: row.customerId,
          supplierId: row.supplierId,
          amount: row.amount,
          paymentMethod: row.paymentMethod,
          bizDate: dayjs(row.bizDate),
          remark: row.remark ?? undefined,
        });
      }
    }
  }, [editing, form, listQuery.data]);

  const saveMut = useMutation({
    mutationFn: (values: FormValues) => {
      const body = {
        type: values.type,
        // 收付款流水是实际资金，credit（冲减应收）仅存在于退换差价场景
        paymentMethod: values.paymentMethod === 'credit' ? 'cash' : values.paymentMethod,
        customerId: values.type === 'receipt' ? values.customerId ?? null : null,
        supplierId: values.type === 'payment' ? values.supplierId ?? null : null,
        amount: values.amount,
        bizDate: values.bizDate.format('YYYY-MM-DD'),
        remark: values.remark?.trim() || null,
      };
      if (editing) {
        return fundApi
          .paymentUpdate({ id: editing.id, ...body, expectedUpdatedAt: editing.updatedAt })
          .then(() => undefined);
      }
      return fundApi.paymentCreate(body).then(() => undefined);
    },
    onSuccess: () => {
      message.success('保存成功（相关单据收款状态已重算）');
      setEditing(null);
      setCreating(false);
      queryClient.invalidateQueries({ queryKey: ['fund'] });
    },
  });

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
    <div>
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
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canPay && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              form.resetFields();
              form.setFieldsValue({ type: 'receipt', paymentMethod: 'cash', bizDate: dayjs() });
              setCreating(true);
            }}
          >
            登记收付款
          </Button>
        )}
      </Space>

      <Table
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1000 }}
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

      {(creating || editing != null) && (
        <Modal
          title={editing ? '编辑收付款' : '登记收付款'}
          open
          onCancel={() => {
            setCreating(false);
            setEditing(null);
          }}
          confirmLoading={saveMut.isPending}
          onOk={() => form.submit()}
        >
          <Form form={form} layout="vertical" onFinish={(v) => saveMut.mutate(v)}>
            <Space size={16} wrap>
              <Form.Item name="type" label="类型" rules={[{ required: true }]} style={{ minWidth: 110 }}>
                <Select
                  options={[
                    { value: 'receipt', label: '收款（客户付给我）' },
                    { value: 'payment', label: '付款（我付给供应商）' },
                  ]}
                />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.type !== b.type}>
                {() => {
                  const t = form.getFieldValue('type') as PayType;
                  return t === 'receipt' ? (
                    <Form.Item
                      name="customerId"
                      label="客户"
                      rules={[{ required: true, message: '请选择客户' }]}
                      style={{ minWidth: 220 }}
                    >
                      <Select
                        showSearch
                        optionFilterProp="label"
                        options={(customerQuery.data?.list ?? []).map((c) => ({ value: c.id, label: c.name }))}
                      />
                    </Form.Item>
                  ) : (
                    <Form.Item
                      name="supplierId"
                      label="供应商"
                      rules={[{ required: true, message: '请选择供应商' }]}
                      style={{ minWidth: 220 }}
                    >
                      <Select
                        showSearch
                        optionFilterProp="label"
                        options={(supplierQuery.data?.list ?? []).map((s) => ({ value: s.id, label: s.name }))}
                      />
                    </Form.Item>
                  );
                }}
              </Form.Item>
              <Form.Item
                name="amount"
                label="金额"
                rules={[{ required: true, message: '请输入金额' }]}
              >
                <InputNumber stringMode min="0.01" precision={2} style={{ width: 140 }} />
              </Form.Item>
              <Form.Item name="paymentMethod" label="支付方式" rules={[{ required: true }]}>
                <Select
                  style={{ width: 130 }}
                  options={[
                    { value: 'cash', label: '现金' },
                    { value: 'wechat', label: '微信' },
                    { value: 'alipay', label: '支付宝' },
                    { value: 'bank', label: '银行转账' },
                  ]}
                />
              </Form.Item>
              <Form.Item name="bizDate" label="业务日期" rules={[{ required: true }]}>
                <DatePicker />
              </Form.Item>
            </Space>
            <Form.Item name="remark" label="备注">
              <Input.TextArea rows={2} maxLength={500} placeholder="如：还 3 月账" />
            </Form.Item>
          </Form>
        </Modal>
      )}
    </div>
  );
}
