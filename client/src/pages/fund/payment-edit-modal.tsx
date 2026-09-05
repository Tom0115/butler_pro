import { useEffect } from 'react';
import { App, DatePicker, Form, Input, InputNumber, Modal, Select, Space } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import type { PaymentRecordDto } from '@butler/api-contracts';
import { fundApi } from '../../api/fund';
import { CustomerSelect, SupplierSelect } from '../../components/select/partner-select';
import { PaymentMethodSelect } from '../../components/select/payment-method-select';

type PayType = 'receipt' | 'payment';

interface PaymentFormValues {
  type: PayType;
  customerId?: number | null;
  supplierId?: number | null;
  amount: string;
  paymentMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
  bizDate: Dayjs;
  remark?: string;
}

/** 编辑目标（含乐观锁 updatedAt） */
export interface PaymentEditTarget {
  id: number;
  updatedAt: string;
}

/**
 * 登记/编辑收付款弹窗（3.5）：收款（客户付给我）/ 付款（我付给供应商）。
 * 收付款流水是实际资金，credit（冲减应收）仅存在于退换差价场景，此处不提供；
 * 任何变更后服务端 FIFO 重算该往来方全部单据付款状态（E5）。
 * 由父级条件渲染（creating || editing != null 才挂载），与原实现一致。
 */
export function PaymentEditModal({
  creating,
  editing,
  initial,
  onClose,
}: {
  /** true = 登记新流水 */
  creating: boolean;
  /** 编辑目标；与 creating 互斥 */
  editing: PaymentEditTarget | null;
  /** 编辑回显所需行数据（父级从列表数据取出） */
  initial: PaymentRecordDto | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<PaymentFormValues>();

  // 登记新流水：清残留并灌默认值（收款 / 现金 / 今天）
  useEffect(() => {
    if (!creating) return;
    form.resetFields();
    form.setFieldsValue({ type: 'receipt', paymentMethod: 'cash', bizDate: dayjs() });
  }, [creating, form]);

  // 编辑：打开时灌入当前行（amount 为 canonical 文本直填）
  useEffect(() => {
    if (creating || !editing || !initial) return;
    form.setFieldsValue({
      type: initial.type as PayType,
      customerId: initial.customerId,
      supplierId: initial.supplierId,
      amount: initial.amount,
      paymentMethod: initial.paymentMethod,
      bizDate: dayjs(initial.bizDate),
      remark: initial.remark ?? undefined,
    });
  }, [creating, editing, initial, form]);

  const saveMut = useMutation({
    mutationFn: (values: PaymentFormValues) => {
      const body = {
        type: values.type,
        // 收付款流水是实际资金，credit（冲减应收）仅存在于退换差价场景
        paymentMethod: values.paymentMethod === 'credit' ? ('cash' as const) : values.paymentMethod,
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
      onClose();
      queryClient.invalidateQueries({ queryKey: ['fund'] });
    },
  });

  return (
    <Modal
      title={editing ? '编辑收付款' : '登记收付款'}
      open
      onCancel={onClose}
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
                  <CustomerSelect placeholder="选择客户" style={{ minWidth: 220 }} />
                </Form.Item>
              ) : (
                <Form.Item
                  name="supplierId"
                  label="供应商"
                  rules={[{ required: true, message: '请选择供应商' }]}
                  style={{ minWidth: 220 }}
                >
                  <SupplierSelect placeholder="选择供应商" style={{ minWidth: 220 }} />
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
            <PaymentMethodSelect credit="exclude" style={{ width: 130 }} />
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
  );
}
