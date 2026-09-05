import { useMemo, useState } from 'react';
import { App, Button, Card, Input, InputNumber, Space, Typography } from 'antd';
import { useMutation, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router';
import { productApi } from '../../api/product';
import { salesApi } from '../../api/sales';
import { CustomerSelect } from '../../components/select/partner-select';
import { PaymentMethodSelect } from '../../components/select/payment-method-select';
import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import { cmpMoney, moneyText } from '../../utils/money';
import { PosLineTable } from './pos-line-table';
import { useSaleLines } from './use-sale-lines';

/**
 * 销售开单（3.3，最高频页面）——手写单据式行内交互：
 * 第一个格子输入回车选中商品 → 自动填充规格/单位/单价，焦点跳数量；
 * 折扣率改动 → 折后单价 = round2(单价 × 折扣率/100)；折后单价可直改（抹零）。
 * 行编辑状态机见 use-sale-lines.ts，行表格见 pos-line-table.tsx。
 * 金额/数量（9.10 string 模式）：行状态与提交 body 均为 canonical 文本；
 * 折扣率是比率保持 number。
 */

interface PayForm {
  customerId?: number | null;
  paymentMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
  paidAmount?: string | null;
}

export default function SalePosPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();

  const [pay, setPay] = useState<PayForm>({ customerId: null, paymentMethod: 'cash', paidAmount: null });
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const debouncedProductSearch = useDebounced(productSearch, 250);

  const productQuery = useQuery({
    queryKey: ['product', 'pos-options', debouncedProductSearch],
    queryFn: () =>
      productApi.productList({
        page: 1,
        pageSize: 20,
        status: 'enabled',
        keywords: debouncedProductSearch || undefined,
      }),
  });

  const productOptions = (productQuery.data?.list ?? []).map((p) => ({
    value: p.id,
    label: `${p.code} ${p.name}${p.spec ? ` ${p.spec}` : ''} · ${money(p.salePrice)}`,
  }));
  const productById = useMemo(() => {
    const map = new Map<number, { name: string; code: string; spec: string | null; unitName: string | null; salePrice: string }>();
    for (const p of productQuery.data?.list ?? []) {
      map.set(p.id, { name: p.name, code: p.code, spec: p.spec, unitName: p.unitName, salePrice: p.salePrice });
    }
    return map;
  }, [productQuery.data]);

  const {
    lines,
    resetLines,
    patch,
    pickProduct,
    onRateChange,
    onUnitPriceChange,
    removeLine,
    filled,
    totalPreview,
    qtyRefs,
  } = useSaleLines(productById);

  const submitMut = useMutation({
    mutationFn: (targetStatus: 'pending' | 'completed') => {
      const total = totalPreview;
      const paidInput = pay.paidAmount == null ? (pay.paymentMethod === 'credit' ? '0' : total) : pay.paidAmount;
      return salesApi.salesCreate({
        customerId: pay.customerId ?? null,
        saleDate: dayjs().format('YYYY-MM-DD'),
        remark: remark.trim() || null,
        paymentMethod: pay.paymentMethod,
        paidAmount: cmpMoney(paidInput, total) > 0 ? total : moneyText(paidInput),
        targetStatus,
        items: filled.map((l) => ({
          productId: l.productId!,
          qty: l.qty!,
          unitPrice: l.unitPrice!,
          discountRate: l.discountRate,
          remark: null,
        })),
      });
    },
    onSuccess: (data) => {
      message.success(`已保存（${data.orderNo}）`);
      resetLines();
      setPay({ customerId: null, paymentMethod: 'cash', paidAmount: null });
      setRemark('');
      navigate('/sale/list');
    },
  });

  function submit(targetStatus: 'pending' | 'completed') {
    if (filled.length === 0) {
      message.warning('请先录入商品');
      return;
    }
    if ((pay.paymentMethod === 'credit' || (pay.paidAmount != null && cmpMoney(pay.paidAmount, totalPreview) < 0)) && pay.customerId == null) {
      message.warning('赊账或部分收款必须先选择客户');
      return;
    }
    setSubmitting(true);
    submitMut.mutate(targetStatus);
    setSubmitting(false);
  }

  return (
    <div style={{ maxWidth: 1180 }}>
      <Typography.Title level={4}>销售开单</Typography.Title>
      <PosLineTable
        lines={lines}
        productOptions={productOptions}
        onProductSearch={setProductSearch}
        qtyRefs={qtyRefs}
        patch={patch}
        pickProduct={pickProduct}
        onRateChange={onRateChange}
        onUnitPriceChange={onUnitPriceChange}
        removeLine={removeLine}
      />

      <div style={{ marginTop: 8, textAlign: 'right' }}>
        <Typography.Text strong style={{ fontSize: 16 }}>
          合计（预览）：{money(totalPreview)}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
          以出库后为准
        </Typography.Text>
      </div>

      <Card size="small" style={{ marginTop: 16 }}>
        <Space size={24} wrap align="start">
          <div>
            <Typography.Text>客户（散客可不选）</Typography.Text>
            <div style={{ marginTop: 4, width: 220 }}>
              <CustomerSelect
                allowClear
                placeholder="散客"
                style={{ width: '100%' }}
                value={pay.customerId}
                onChange={(v) => setPay((s) => ({ ...s, customerId: v ?? null }))}
              />
            </div>
          </div>
          <div>
            <Typography.Text>支付方式</Typography.Text>
            <div style={{ marginTop: 4, width: 140 }}>
              <PaymentMethodSelect
                style={{ width: '100%' }}
                value={pay.paymentMethod}
                onChange={(v) => setPay((s) => ({ ...s, paymentMethod: v }))}
              />
            </div>
          </div>
          <div>
            <Typography.Text>实收金额（部分收款挂应收）</Typography.Text>
            <div style={{ marginTop: 4 }}>
              <InputNumber
                stringMode
                min="0"
                precision={2}
                value={pay.paidAmount ?? null}
                onChange={(v) => setPay((s) => ({ ...s, paidAmount: v }))}
                placeholder={`默认 ${money(totalPreview)}`}
                style={{ width: 160 }}
              />
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <Typography.Text>备注</Typography.Text>
            <div style={{ marginTop: 4 }}>
              <Input
                maxLength={500}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="如：明天下午给张三送货"
              />
            </div>
          </div>
        </Space>
        <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={() => submit('pending')} loading={submitting}>
            存为待出库
          </Button>
          <Button type="primary" onClick={() => submit('completed')} loading={submitting}>
            立即出库（{money(totalPreview)}）
          </Button>
        </div>
      </Card>
    </div>
  );
}
