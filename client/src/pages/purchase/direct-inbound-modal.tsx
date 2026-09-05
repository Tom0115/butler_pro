import { App, Button, Form, Input, InputNumber, Modal, Space, Typography } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { purchaseApi } from '../../api/purchase';
import { SupplierSelect } from '../../components/select/partner-select';
import { ProductSelect } from '../../components/select/product-select';
import { money } from '../../utils/format';
import { lineAmountText, sumText } from '../../utils/money';

/**
 * 免单直入弹窗（3.2）：急用货跳过开单直接入库（仅管理员）。
 * 明细行金额/合计为本地预览，以入库后为准（9.10）。
 */
export function DirectInboundModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();

  const directRows = (Form.useWatch('items', form) ?? []) as Array<{
    productId?: number;
    qty?: string;
    unitPrice?: string;
  }>;
  const directTotal = sumText(...directRows.map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0')));

  const directMut = useMutation({
    mutationFn: (values: {
      supplierId: number;
      freight: string;
      remark?: string;
      items: Array<{ productId: number; qty: string; unitPrice: string }>;
    }) =>
      purchaseApi.directInbound({
        supplierId: values.supplierId,
        freight: values.freight ?? '0',
        remark: values.remark?.trim() || null,
        items: values.items,
      }),
    onSuccess: ({ receiptNo }) => {
      message.success(`入库成功（${receiptNo}）`);
      onClose();
      form.resetFields();
      queryClient.invalidateQueries({ queryKey: ['purchase'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  return (
    <Modal
      title="免单直入（急用货直接入库）"
      width={760}
      open={open}
      onCancel={onClose}
      confirmLoading={directMut.isPending}
      onOk={() => form.submit()}
      okText="确认入库"
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{ freight: '0', items: [{}] }}
        onFinish={(v) => directMut.mutate(v)}
      >
        <Space size={16} wrap>
          <Form.Item
            name="supplierId"
            label="供应商"
            rules={[{ required: true, message: '请选择供应商' }]}
            style={{ minWidth: 240 }}
          >
            <SupplierSelect enabled={open} placeholder="选择供应商" style={{ minWidth: 240 }} />
          </Form.Item>
          <Form.Item name="freight" label="运费（按实收金额比例摊入成本）">
            <InputNumber stringMode min="0" precision={2} style={{ width: 140 }} />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input maxLength={500} style={{ width: 200 }} placeholder="选填" />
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
                    <ProductSelect enabled={open} onlyEnabled style={{ minWidth: 320 }} />
                  </Form.Item>
                  <Form.Item
                    name={[field.name, 'qty']}
                    rules={[{ required: true, message: '数量' }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber stringMode min="0.01" precision={2} placeholder="数量" style={{ width: 100 }} />
                  </Form.Item>
                  <Form.Item
                    name={[field.name, 'unitPrice']}
                    rules={[{ required: true, message: '单价' }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber stringMode min="0" precision={2} placeholder="单价" style={{ width: 100 }} />
                  </Form.Item>
                  <Typography.Text type="secondary" style={{ width: 90, display: 'inline-block' }}>
                    {money(lineAmountText(directRows[field.name]?.unitPrice ?? '0', directRows[field.name]?.qty ?? '0'))}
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
          <Typography.Text strong>合计（预览）：{money(directTotal)}</Typography.Text>
          <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
            以入库后为准
          </Typography.Text>
        </div>
      </Form>
    </Modal>
  );
}
