import { useEffect } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Typography } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { saleReturnApi, salesApi } from '../../api/sales';
import { CustomerSelect } from '../../components/select/partner-select';
import { ProductSelect } from '../../components/select/product-select';
import { PaymentMethodSelect } from '../../components/select/payment-method-select';
import { money } from '../../utils/format';
import { cmpMoney, lineAmountText, subText, sumText } from '../../utils/money';

type Direction = 'in' | 'out';
interface ReturnItemRow {
  direction: Direction;
  productId?: number;
  qty?: string;
  unitPrice?: string;
}

/**
 * 新增销售退换货弹窗（3.3 / D6）：一张单覆盖退货与换货。
 * 关联原销售单 → 带出客户与商品（退回行默认原售价）；换出行按现售价。
 * 差价 = 换出 - 退回（>0 客户补收 / <0 退现款 / credit 冲减应收）。
 * 支持 ?from=<salesOrderId> 直达带入（销售单列表"退换货"入口）。
 */
export function SaleReturnCreateModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const [searchParams] = useSearchParams();

  const poOptionsQuery = useQuery({
    queryKey: ['sale', 'list', 'return-options'],
    queryFn: () => salesApi.salesList({ page: 1, pageSize: 50, status: 'completed' }),
    enabled: open,
  });
  const pickedPoId = Form.useWatch('salesOrderId', form);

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
      onClose();
      form.resetFields();
      queryClient.invalidateQueries({ queryKey: ['sale'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  return (
    <Modal
      title="新增销售退换货"
      width={880}
      open={open}
      onCancel={onClose}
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
            <CustomerSelect enabled={open} allowClear placeholder="散客可空" />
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
                      <ProductSelect enabled={open} placeholder="搜索商品" style={{ minWidth: 280 }} />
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
            <PaymentMethodSelect credit="offset" style={{ width: 150 }} />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  );
}
