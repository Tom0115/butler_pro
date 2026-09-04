import { useEffect, useState } from 'react';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { MinusCircleOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { PAYMENT_METHOD_NAMES, type SaleReturnDto } from '@butler/api-contracts';
import { saleReturnApi, salesApi } from '../../api/sales';
import { productApi } from '../../api/product';
import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import { cmpMoney, lineAmountText, subText, sumText } from '../../utils/money';
import { usePermission } from '../../hooks/usePermission';

/**
 * 销售退换货（3.3 / D6）：一张单覆盖退货与换货。
 * 关联原销售单 → 带出客户与商品（退回行默认原售价）；换出行按现售价。
 * 差价 = 换出 - 退回（>0 客户补收 / <0 退现款 / credit 冲减应收）。
 */

type Direction = 'in' | 'out';
interface ReturnItemRow {
  direction: Direction;
  productId?: number;
  qty?: string;
  unitPrice?: string;
}

export default function SaleReturnPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canVoid = has('sale.void');
  const canPos = has('sale.pos');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);

  const listQuery = useQuery({
    queryKey: ['sale', 'return', 'list', { page, pageSize, keyword: debouncedKeyword }],
    queryFn: () => saleReturnApi.saleReturnList({ page, pageSize, keyword: debouncedKeyword || undefined }),
    placeholderData: (prev) => prev,
  });

  // 新建弹窗
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [productSearch, setProductSearch] = useState('');
  const debouncedProductSearch = useDebounced(productSearch, 300);
  const [searchParams] = useSearchParams();

  const productQuery = useQuery({
    queryKey: ['product', 'return-options', debouncedProductSearch],
    queryFn: () => productApi.productList({ page: 1, pageSize: 20, keywords: debouncedProductSearch || undefined }),
    enabled: open,
  });
  const poOptionsQuery = useQuery({
    queryKey: ['sale', 'list', 'return-options'],
    queryFn: () => salesApi.salesList({ page: 1, pageSize: 50, status: 'completed' }),
    enabled: open,
  });
  const pickedPoId = Form.useWatch('salesOrderId', form);

  const productOptions = (productQuery.data?.list ?? []).map((p) => ({
    value: p.id,
    label: `${p.code} ${p.name}${p.spec ? ` ${p.spec}` : ''}`,
  }));

  /** 关联原销售单：带出客户与商品（退回行，原售价） */
  useEffect(() => {
    if (!open) return;
    const fromParam = searchParams.get('from');
    const poId = fromParam != null ? Number(fromParam) : (pickedPoId as number | null | undefined);
    if (poId == null || Number.isNaN(poId)) return;
    if (pickedPoId != null && poId === Number(pickedPoId)) return;
    salesApi
      .salesDetail({ id: poId })
      .then((d) => {
        form.setFieldsValue({
          salesOrderId: poId,
          customerId: d.customerId,
          items: (d.items ?? []).map((it) => ({ direction: 'in' as const, productId: it.productId, qty: it.qty, unitPrice: it.unitPrice })),
        });
        message.info(`已带入原单 ${d.orderNo} 的明细，请核对退回数量`);
      })
      .catch(() => undefined);
  }, [open, searchParams]);

  const itemRows = (Form.useWatch('items', form) ?? []) as ReturnItemRow[];
  const returnAmount = sumText(
    ...itemRows.filter((r) => r.direction === 'in').map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0')),
  );
  const exchangeAmount = sumText(
    ...itemRows.filter((r) => r.direction === 'out').map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0')),
  );
  const diffAmount = subText(exchangeAmount, returnAmount);

  const createMut = useMutation({
    mutationFn: (values: {
      salesOrderId?: number | null;
      customerId?: number | null;
      refundMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
      remark?: string;
      items: ReturnItemRow[];
    }) =>
      saleReturnApi.saleReturnCreate({
        salesOrderId: values.salesOrderId ?? null,
        customerId: values.customerId ?? null,
        refundMethod: values.refundMethod,
        remark: values.remark?.trim() || null,
        items: values.items
          .filter((i) => i.productId != null && cmpMoney(i.qty ?? '0', '0') > 0)
          .map((i) => ({ direction: i.direction, productId: i.productId!, qty: i.qty!, unitPrice: i.unitPrice! })),
      }),
    onSuccess: ({ returnNo }) => {
      message.success(`退换货已确认（${returnNo}）`);
      setOpen(false);
      form.resetFields();
      queryClient.invalidateQueries({ queryKey: ['sale'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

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
                  onClick={() => {
                    let reason = '';
                    Modal.confirm({
                      title: '作废退换货单',
                      content: (
                        <Input.TextArea
                          placeholder="作废原因（必填）"
                          rows={2}
                          onChange={(e) => {
                            reason = e.target.value;
                          }}
                        />
                      ),
                      okText: '确认作废',
                      onOk: () =>
                        new Promise<void>((resolve, reject) => {
                          if (!reason.trim()) {
                            message.error('请填写作废原因');
                            reject(new Error('required'));
                            return;
                          }
                          cancelMut.mutate(record.id, { onSuccess: () => resolve() });
                        }),
                    });
                  }}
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
    <div>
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

      <Table
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1150 }}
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

      <Modal
        title="新增销售退换货"
        width={880}
        open={open}
        onCancel={() => setOpen(false)}
        confirmLoading={createMut.isPending}
        onOk={() => form.submit()}
        okText="确认退换货"
      >
        <Form form={form} layout="vertical" initialValues={{ items: [{ direction: 'in' }], refundMethod: 'cash' }} onFinish={(v) => createMut.mutate(v)}>
          <Space size={16} wrap>
            <Form.Item name="salesOrderId" label="关联原销售单（可选）" style={{ minWidth: 250 }}>
              <Select
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="选择后带出商品与原价"
                options={(poOptionsQuery.data?.list ?? [])
                  .filter((o) => o.status === 'completed')
                  .map((o) => ({ value: o.id, label: `${o.orderNo}（${o.customerName ?? '散客'}）` }))}
                loading={poOptionsQuery.isFetching}
              />
            </Form.Item>
            <Form.Item name="customerId" label="客户（散客可空）" style={{ minWidth: 200 }}>
              <CustomerSelect open={open} />
            </Form.Item>
            <Form.Item name="remark" label="备注">
              <Input maxLength={500} style={{ width: 180 }} placeholder="选填" />
            </Form.Item>
          </Space>

          <Form.List name="items">
            {(fields, { add, remove }) => (
              <>
                <div style={{ marginBottom: 4 }}>
                  <Space size={8}>
                    <Button size="small" icon={<PlusOutlined />} onClick={() => add({ direction: 'in' })}>
                      加退回行
                    </Button>
                    <Button size="small" icon={<PlusOutlined />} onClick={() => add({ direction: 'out' })}>
                      加换出行
                    </Button>
                  </Space>
                </div>
                {fields.map((field) => {
                  const dir = (form.getFieldValue(['items', field.name, 'direction']) ?? 'in') as Direction;
                  const isOut = dir === 'out';
                  return (
                    <Space key={field.key} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                      <Form.Item name={[field.name, 'direction']} style={{ marginBottom: 0, width: 80 }}>
                        <Select
                          options={[
                            { value: 'in', label: '退回' },
                            { value: 'out', label: '换出' },
                          ]}
                          onChange={() => form.setFieldValue(['items', field.name], { direction: isOut ? 'in' : 'out' })}
                        />
                      </Form.Item>
                      <Form.Item
                        name={[field.name, 'productId']}
                        rules={[{ required: true, message: '商品' }]}
                        style={{ minWidth: 280, marginBottom: 0 }}
                      >
                        <Select
                          showSearch
                          filterOption={false}
                          placeholder="搜索商品"
                          onSearch={setProductSearch}
                          options={productOptions}
                          loading={productQuery.isFetching}
                        />
                      </Form.Item>
                      <Form.Item name={[field.name, 'qty']} rules={[{ required: true, message: '数量' }]} style={{ marginBottom: 0 }}>
                        <InputNumber stringMode min="0.01" precision={2} placeholder="数量" style={{ width: 100 }} />
                      </Form.Item>
                      <Form.Item name={[field.name, 'unitPrice']} rules={[{ required: true, message: '单价' }]} style={{ marginBottom: 0 }}>
                        <InputNumber stringMode min="0" precision={2} placeholder={isOut ? '现售价' : '原售价'} style={{ width: 100 }} />
                      </Form.Item>
                      <Typography.Text type="secondary" style={{ width: 90, display: 'inline-block' }}>
                        {money(lineAmountText(itemRows[field.name]?.unitPrice ?? '0', itemRows[field.name]?.qty ?? '0'))}
                      </Typography.Text>
                      <MinusCircleOutlined
                        style={{ color: '#999' }}
                        onClick={() => (fields.length > 1 ? remove(field.name) : message.warning('至少保留一条明细'))}
                      />
                    </Space>
                  );
                })}
              </>
            )}
          </Form.List>

          <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <Space size={16}>
              <Typography.Text>
                退回：<Typography.Text type="danger">{money(returnAmount)}</Typography.Text>
              </Typography.Text>
              <Typography.Text>
                换出：<Typography.Text>{money(exchangeAmount)}</Typography.Text>
              </Typography.Text>
              <Typography.Text>
                差价：
                <Typography.Text type={cmpMoney(diffAmount, '0') > 0 ? 'warning' : cmpMoney(diffAmount, '0') < 0 ? 'success' : undefined}>
                  {money(diffAmount)}（{cmpMoney(diffAmount, '0') > 0 ? '客户补收' : cmpMoney(diffAmount, '0') < 0 ? '退客户' : '无需结算'}）
                </Typography.Text>
              </Typography.Text>
            </Space>
            <Form.Item name="refundMethod" label="差价结算方式" style={{ marginBottom: 0 }}>
              <Select
                style={{ width: 150 }}
                options={[
                  { value: 'cash', label: '现金' },
                  { value: 'wechat', label: '微信' },
                  { value: 'alipay', label: '支付宝' },
                  { value: 'bank', label: '银行转账' },
                  { value: 'credit', label: '冲减应收' },
                ]}
              />
            </Form.Item>
          </div>
        </Form>
      </Modal>
    </div>
  );
}

function CustomerSelect({ open }: { open: boolean }) {
  const customerQuery = useQuery({
    queryKey: ['partner', 'customer', 'return-options'],
    queryFn: () => import('../../api/product').then((m) => m.partnerApi.customerList({ page: 1, pageSize: 100 })),
    enabled: open,
  });
  return (
    <Select
      showSearch
      optionFilterProp="label"
      allowClear
      placeholder="散客可空"
      options={(customerQuery.data?.list ?? []).map((c) => ({ value: c.id, label: c.name }))}
    />
  );
}
