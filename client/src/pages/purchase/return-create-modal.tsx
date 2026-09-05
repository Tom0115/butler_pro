import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Typography } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PURCHASE_ORDER_STATUS } from '@butler/api-contracts';
import { purchaseApi, purchaseReturnApi } from '../../api/purchase';
import { SupplierSelect } from '../../components/select/partner-select';
import { ProductSelect } from '../../components/select/product-select';
import { money } from '../../utils/format';
import { lineAmountText, sumText } from '../../utils/money';

interface ReturnItemRow {
  productId?: number;
  qty?: string;
  unitPrice?: string;
}

/**
 * 采购退货新建弹窗（3.2 / A7）：关联采购单可带出商品与原订购单价；
 * 确认即生效（库存减少，按当前均价扣成本）。
 */
export function PurchaseReturnCreateModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();

  // 关联采购单下拉（全部单，选带出商品与原价）
  const poQuery = useQuery({
    queryKey: ['purchase', 'list', 'options'],
    queryFn: () => purchaseApi.purchaseList({ page: 1, pageSize: 50 }),
    enabled: open,
  });

  const rows = (Form.useWatch('items', form) ?? []) as ReturnItemRow[];
  const totalPreview = sumText(...rows.map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0')));

  /** 关联采购单变化：带出该单商品与原订购单价（qty 留空手填） */
  function onPickPo(poId: number | null | undefined) {
    if (poId == null) return;
    purchaseApi
      .purchaseDetail({ id: poId })
      .then((d) => {
        form.setFieldsValue({
          items: (d.items ?? []).map((it) => ({ productId: it.productId, unitPrice: it.unitPrice })),
        });
      })
      .catch(() => undefined);
  }

  const createMut = useMutation({
    mutationFn: (values: {
      supplierId: number;
      purchaseOrderId?: number | null;
      remark?: string;
      items: ReturnItemRow[];
    }) =>
      purchaseReturnApi.purchaseReturnCreate({
        supplierId: values.supplierId,
        purchaseOrderId: values.purchaseOrderId ?? null,
        remark: values.remark?.trim() || null,
        items: values.items.map((i) => ({
          productId: i.productId!,
          qty: i.qty!,
          unitPrice: i.unitPrice!,
        })),
      }),
    onSuccess: ({ returnNo }) => {
      message.success(`退货成功（${returnNo}）`);
      onClose();
      form.resetFields();
      queryClient.invalidateQueries({ queryKey: ['purchase'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  return (
    <Modal
      title="新增采购退货"
      width={820}
      open={open}
      onCancel={onClose}
      confirmLoading={createMut.isPending}
      onOk={() => form.submit()}
      okText="确认退货"
    >
      <Form form={form} layout="vertical" initialValues={{ items: [{}] }} onFinish={(v) => createMut.mutate(v)}>
        <Space size={16} wrap>
          <Form.Item
            name="supplierId"
            label="供应商"
            rules={[{ required: true, message: '请选择供应商' }]}
            style={{ minWidth: 240 }}
          >
            <SupplierSelect enabled={open} placeholder="选择供应商" style={{ minWidth: 240 }} />
          </Form.Item>
          <Form.Item name="purchaseOrderId" label="关联采购单（可选，带出商品与原价）">
            <Select
              showSearch
              optionFilterProp="label"
              allowClear
              placeholder="选择原采购单"
              style={{ minWidth: 220 }}
              options={(poQuery.data?.list ?? [])
                .filter((o) => o.status !== PURCHASE_ORDER_STATUS.CANCELLED)
                .map((o) => ({ value: o.id, label: `${o.orderNo}（${o.supplierName}）` }))}
              onChange={onPickPo}
              loading={poQuery.isFetching}
            />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input maxLength={500} style={{ width: 180 }} placeholder="选填" />
          </Form.Item>
        </Space>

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
                    <ProductSelect enabled={open} style={{ minWidth: 320 }} />
                  </Form.Item>
                  <Form.Item
                    name={[field.name, 'qty']}
                    rules={[{ required: true, message: '数量' }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber stringMode min="0.01" precision={2} placeholder="退货数量" style={{ width: 110 }} />
                  </Form.Item>
                  <Form.Item
                    name={[field.name, 'unitPrice']}
                    rules={[{ required: true, message: '单价' }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber stringMode min="0" precision={2} placeholder="退货单价" style={{ width: 110 }} />
                  </Form.Item>
                  <Typography.Text type="secondary" style={{ width: 90, display: 'inline-block' }}>
                    {money(lineAmountText(rows[field.name]?.unitPrice ?? '0', rows[field.name]?.qty ?? '0'))}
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
            以保存后为准；退货成本按当前均价扣减
          </Typography.Text>
        </div>
      </Form>
    </Modal>
  );
}
