import { useEffect } from 'react';
import { App, Button, Card, DatePicker, Form, Input, InputNumber, Space, Typography } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { useNavigate, useParams } from 'react-router';
import type { PurchaseInitialPaymentInput, PurchaseItemInput } from '@butler/api-contracts';
import type { PaymentMethod } from '@butler/api-contracts';
import { purchaseApi } from '../../api/purchase';
import { SupplierSelect } from '../../components/select/partner-select';
import { PaymentMethodSelect } from '../../components/select/payment-method-select';
import { ProductSelect } from '../../components/select/product-select';
import { money } from '../../utils/format';
import { cmpMoney, lineAmountText, sumText } from '../../utils/money';
import { usePermission } from '../../hooks/use-permission';

/**
 * 采购单新建/编辑（3.2）：供应商 + 明细行（商品/数量/单价）。
 * 行金额与合计仅作本地预览展示，提交不含金额字段——以服务端落库为准（9.10）。
 * 选商品自动带出最近进价（从未进过用均价），需 product.cost 权限；可改。
 */

interface ItemRow {
  productId?: number;
  orderedQty?: string;
  unitPrice?: string;
}

export default function PurchaseFormPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { id } = useParams();
  const editingId = id ? Number(id) : null;
  const [form] = Form.useForm();

  const detailQuery = useQuery({
    queryKey: ['purchase', 'detail', editingId],
    queryFn: () => purchaseApi.purchaseDetail({ id: editingId! }),
    enabled: editingId != null,
  });

  // 编辑回显注入：保证 Select 显示已选商品名（远程搜索结果不含未搜到的已选商品）
  const echoOptions = (detailQuery.data?.items ?? []).map((it) => ({
    productId: it.productId,
    productCode: it.productCode,
    productName: it.productName,
    spec: it.spec,
  }));

  // 最近进价带出（3.2）：商品 → 默认采购单价（最近进价，无则均价）；仅 product.cost 角色可见
  const canSeeCost = usePermission().has('product.cost');

  /** 商品选中：自动带出默认采购单价（可改） */
  function onProductPicked(fieldName: number, product?: { lastCostPrice: string | null; avgCost: string | null }) {
    if (!canSeeCost || !product) return;
    const suggest = product.lastCostPrice ?? product.avgCost;
    if (suggest != null && cmpMoney(suggest, '0') > 0) {
      form.setFieldValue(['items', fieldName, 'unitPrice'], suggest);
    }
  }

  // 编辑回显
  useEffect(() => {
    if (!editingId || !detailQuery.data) return;
    const d = detailQuery.data;
    form.setFieldsValue({
      supplierId: d.supplierId,
      orderDate: dayjs(d.orderDate),
      expectedArrivalDate: d.expectedArrivalDate ? dayjs(d.expectedArrivalDate) : null,
      logisticsNo: d.logisticsNo,
      remark: d.remark,
      items: (d.items ?? []).map((it) => ({
        productId: it.productId,
        orderedQty: it.orderedQty,
        unitPrice: it.unitPrice,
      })),
    });
  }, [editingId, detailQuery.data, form]);

  // 行金额预览（仅展示；提交不含金额，落库以服务端为准）
  const rows = (Form.useWatch('items', form) ?? []) as ItemRow[];
  const totalPreview = sumText(...rows.map((r) => lineAmountText(r.unitPrice ?? '0', r.orderedQty ?? '0')));

  async function onSubmit(values: {
    supplierId: number;
    orderDate: Dayjs;
    expectedArrivalDate: Dayjs | null;
    logisticsNo?: string;
    remark?: string;
    items: PurchaseItemInput[];
    initialPayment?: { amount?: string; paymentMethod?: PaymentMethod; remark?: string };
  }) {
    // 开单登记付款（3.2 先款后货，仅新建）：填了金额且 > 0 才记付款流水
    const ipAmount = values.initialPayment?.amount;
    const ipMethod = values.initialPayment?.paymentMethod;
    const initialPayment =
      ipAmount && cmpMoney(ipAmount, '0') > 0 && ipMethod
        ? {
            amount: ipAmount,
            paymentMethod: ipMethod as PurchaseInitialPaymentInput['paymentMethod'],
            remark: values.initialPayment?.remark?.trim() || null,
          }
        : null;
    const body = {
      supplierId: values.supplierId,
      orderDate: values.orderDate.format('YYYY-MM-DD'),
      expectedArrivalDate: values.expectedArrivalDate ? values.expectedArrivalDate.format('YYYY-MM-DD') : null,
      logisticsNo: values.logisticsNo?.trim() || null,
      remark: values.remark?.trim() || null,
      items: values.items,
    };
    if (editingId) {
      await purchaseApi.purchaseUpdate({
        id: editingId,
        ...body,
        expectedUpdatedAt: detailQuery.data!.updatedAt,
      });
    } else {
      await purchaseApi.purchaseCreate({ ...body, initialPayment });
    }
    message.success('保存成功');
    navigate('/purchase/list');
  }

  return (
    <div style={{ maxWidth: 980 }}>
      <Typography.Title level={4}>{editingId ? '编辑采购单' : '新增采购单'}</Typography.Title>
      <Form
        form={form}
        layout="vertical"
        onFinish={(v) => onSubmit(v).catch(() => undefined)}
        initialValues={{ orderDate: dayjs(), items: [{}] }}
      >
        <Card size="small" style={{ marginBottom: 16 }}>
          <Space size={16} wrap>
            <Form.Item
              name="supplierId"
              label="供应商"
              rules={[{ required: true, message: '请选择供应商' }]}
              style={{ minWidth: 260 }}
            >
              <SupplierSelect placeholder="选择供应商" style={{ minWidth: 260 }} />
            </Form.Item>
            <Form.Item name="orderDate" label="单据日期" rules={[{ required: true }]}>
              <DatePicker />
            </Form.Item>
            <Form.Item name="expectedArrivalDate" label="预计到货（超期提醒）">
              <DatePicker />
            </Form.Item>
            <Form.Item name="logisticsNo" label="物流单号">
              <Input maxLength={64} style={{ width: 180 }} />
            </Form.Item>
          </Space>
        </Card>

        <Card size="small" title="采购明细">
          <Form.List name="items">
            {(fields, { add, remove }) => (
              <>
                {fields.map((field) => (
                  <Space key={field.key} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                    <Form.Item
                      name={[field.name, 'productId']}
                      rules={[{ required: true, message: '请选择商品' }]}
                      style={{ minWidth: 320, marginBottom: 0 }}
                    >
                      <ProductSelect
                        style={{ minWidth: 320 }}
                        onlyEnabled
                        searchHints
                        extraOptions={echoOptions}
                        onPick={(p) => onProductPicked(field.name, p)}
                      />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, 'orderedQty']}
                      rules={[{ required: true, message: '数量' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <InputNumber stringMode min="0.01" precision={2} placeholder="数量" style={{ width: 110 }} />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, 'unitPrice']}
                      rules={[{ required: true, message: '单价' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <InputNumber stringMode min="0" precision={2} placeholder="单价" style={{ width: 110 }} />
                    </Form.Item>
                    <Typography.Text type="secondary" style={{ width: 100, display: 'inline-block' }}>
                      {money(lineAmountText(rows[field.name]?.unitPrice ?? '0', rows[field.name]?.orderedQty ?? '0'))}
                    </Typography.Text>
                    <MinusCircleOutlined
                      style={{ color: '#999' }}
                      onClick={() => (fields.length > 1 ? remove(field.name) : message.warning('至少保留一条明细'))}
                    />
                  </Space>
                ))}
                <Button type="dashed" icon={<PlusOutlined />} onClick={() => add()} block>
                  添加商品行
                </Button>
              </>
            )}
          </Form.List>
          <div style={{ marginTop: 12, textAlign: 'right' }}>
            <Typography.Text strong>合计（预览）：{money(totalPreview)}</Typography.Text>
            <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
              以保存后为准
            </Typography.Text>
          </div>
        </Card>

        {!editingId && (
          <Card size="small" title="开单登记付款（先款后货，选填）" style={{ marginTop: 16 }}>
            <Space size={16} wrap>
              <Form.Item
                name={['initialPayment', 'amount']}
                label="付款金额"
                rules={[
                  {
                    validator: (_r, v: string | undefined) =>
                      !v || cmpMoney(v, '0') > 0
                        ? Promise.resolve()
                        : Promise.reject(new Error('付款金额须大于 0')),
                  },
                ]}
              >
                <InputNumber stringMode min="0" precision={2} placeholder="如 1000.00" style={{ width: 150 }} />
              </Form.Item>
              <Form.Item
                name={['initialPayment', 'paymentMethod']}
                label="支付方式"
                dependencies={[['initialPayment', 'amount']]}
                rules={[
                  ({ getFieldValue }) => ({
                    validator: (_r, v: PaymentMethod | undefined) => {
                      const amt = getFieldValue(['initialPayment', 'amount']) as string | undefined;
                      if (amt && cmpMoney(amt, '0') > 0 && !v) {
                        return Promise.reject(new Error('已填付款金额时必须选择支付方式'));
                      }
                      return Promise.resolve();
                    },
                  }),
                ]}
              >
                <PaymentMethodSelect credit="exclude" placeholder="选择支付方式" style={{ width: 140 }} />
              </Form.Item>
              <Form.Item name={['initialPayment', 'remark']} label="付款备注">
                <Input maxLength={200} placeholder="选填" style={{ width: 240 }} />
              </Form.Item>
            </Space>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              付款立即记入资金流水：货未到时表现为该供应商预付（负余额），货到入库后自动核销本单。
            </Typography.Text>
          </Card>
        )}

        <Card size="small" style={{ marginTop: 16 }}>
          <Space size={16} wrap>
            <Form.Item name="remark" label="备注" style={{ minWidth: 420 }}>
              <Input.TextArea rows={2} maxLength={500} placeholder="选填" />
            </Form.Item>
          </Space>
          <div style={{ textAlign: 'right' }}>
            <Space>
              <Button onClick={() => navigate('/purchase/list')}>取消</Button>
              <Button type="primary" htmlType="submit">
                保存
              </Button>
            </Space>
          </div>
        </Card>
      </Form>
    </div>
  );
}
