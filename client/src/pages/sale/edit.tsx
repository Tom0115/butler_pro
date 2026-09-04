import { useEffect, useMemo, useRef, useState } from 'react';
import { App, Button, Card, Input, InputNumber, Select, Space, Spin, Typography } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useNavigate, useParams } from 'react-router';
import { salesApi } from '../../api/sales';
import { partnerApi } from '../../api/product';
import { money } from '../../utils/format';
import { cmpMoney, lineAmountText, sumText } from '../../utils/money';

/** 销售单编辑（3.3）：pending 自由改；已出库单保存时服务端自动冲正重出（B6/D1） */

interface EditLine {
  key: number;
  productId: number;
  name: string;
  code: string;
  spec: string | null;
  unitName: string | null;
  qty: string | null;
  unitPrice: string | null;
  discountRate: number;
}

let seq = 1;

export default function SaleEditPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { id } = useParams();
  const orderId = Number(id);
  const [lines, setLines] = useState<EditLine[]>([]);
  const [pay, setPay] = useState<{ paymentMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit'; paidAmount: string | null }>({
    paymentMethod: 'cash',
    paidAmount: null,
  });
  const [remark, setRemark] = useState('');
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState('');
  const qtyRefs = useRef(new Map<number, { focus: () => void }>());

  const customerQuery = useQuery({
    queryKey: ['partner', 'customer', 'edit-options'],
    queryFn: () => partnerApi.customerList({ page: 1, pageSize: 100 }),
  });

  const detailQuery = useQuery({
    queryKey: ['sale', 'detail', orderId],
    queryFn: () => salesApi.salesDetail({ id: orderId }),
  });

  useEffect(() => {
    const d = detailQuery.data;
    if (!d) return;
    setLines(
      (d.items ?? []).map((it) => ({
        key: seq++,
        productId: it.productId,
        name: it.productName,
        code: it.productCode,
        spec: it.spec,
        unitName: it.unitName,
        qty: it.qty,
        unitPrice: it.unitPrice,
        discountRate: it.discountRate,
      })),
    );
    setPay({ paymentMethod: d.paymentMethod, paidAmount: d.paidAmount });
    setCustomerId(d.customerId);
    setRemark(d.remark ?? '');
    setUpdatedAt(d.updatedAt);
  }, [detailQuery.data]);

  const total = useMemo(
    () => sumText(...lines.map((l) => lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'))),
    [lines],
  );

  function patch(key: number, part: Partial<EditLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...part } : l)));
  }

  const saveMut = useMutation({
    mutationFn: () =>
      salesApi.salesUpdate({
        id: orderId,
        customerId,
        saleDate: dayjs().format('YYYY-MM-DD'),
        remark: remark.trim() || null,
        paymentMethod: pay.paymentMethod,
        paidAmount: pay.paidAmount ?? '0',
        expectedUpdatedAt: updatedAt,
        items: lines
          .filter((l) => cmpMoney(l.qty ?? '0', '0') > 0)
          .map((l) => ({
            productId: l.productId,
            qty: l.qty!,
            unitPrice: l.unitPrice!,
            discountRate: l.discountRate,
            remark: null,
          })),
      }),
    onSuccess: () => {
      message.success('保存成功');
      navigate('/sale/list');
    },
  });

  if (detailQuery.isFetching && lines.length === 0) {
    return <Spin style={{ display: 'block', margin: '80px auto' }} />;
  }

  return (
    <div style={{ maxWidth: 1100 }}>
      <Typography.Title level={4}>编辑销售单（保存后自动冲正重出）</Typography.Title>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '2px solid #f0f0f0' }}>
            <th style={{ padding: '6px 4px' }}>商品名称</th>
            <th style={{ padding: '6px 4px', width: 110 }}>规格型号</th>
            <th style={{ padding: '6px 4px', width: 100 }}>数量</th>
            <th style={{ padding: '6px 4px', width: 60 }}>单位</th>
            <th style={{ padding: '6px 4px', width: 110 }}>折后单价</th>
            <th style={{ padding: '6px 4px', width: 90 }}>折扣率</th>
            <th style={{ padding: '6px 4px', width: 110, textAlign: 'right' }}>金额</th>
            <th style={{ width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const amount = lineAmountText(l.unitPrice ?? '0', l.qty ?? '0');
            return (
              <tr key={l.key} style={{ borderBottom: '1px solid #f5f5f5' }}>
                <td style={{ padding: '4px' }}>
                  {l.code} {l.name}
                </td>
                <td style={{ padding: '4px', color: '#888' }}>{l.spec ?? '—'}</td>
                <td style={{ padding: '4px' }}>
                  <InputNumber
                    stringMode
                    ref={(el) => {
                      if (el) qtyRefs.current.set(l.key, el);
                    }}
                    min="0"
                    precision={2}
                    value={l.qty}
                    onChange={(v) => patch(l.key, { qty: v })}
                    style={{ width: '100%' }}
                  />
                </td>
                <td style={{ padding: '4px', color: '#888' }}>{l.unitName ?? '—'}</td>
                <td style={{ padding: '4px' }}>
                  <InputNumber
                    stringMode
                    min="0"
                    precision={2}
                    value={l.unitPrice}
                    onChange={(v) => patch(l.key, { unitPrice: v })}
                    style={{ width: '100%' }}
                  />
                </td>
                <td style={{ padding: '4px' }}>
                  <InputNumber
                    min={0.01}
                    max={100}
                    precision={2}
                    value={l.discountRate}
                    onChange={(v) => patch(l.key, { discountRate: v ?? 100 })}
                    style={{ width: '100%' }}
                  />
                </td>
                <td style={{ padding: '4px', textAlign: 'right', fontWeight: 600 }}>{money(amount)}</td>
                <td style={{ textAlign: 'center' }}>
                  <Button
                    type="text"
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((x) => x.key !== l.key) : prev))}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div style={{ marginTop: 8, textAlign: 'right' }}>
        <Typography.Text strong style={{ fontSize: 16 }}>
          合计（预览）：{money(total)}
        </Typography.Text>
      </div>

      <Card size="small" style={{ marginTop: 16 }}>
        <Space size={16} wrap align="start">
          <div>
            <Typography.Text>客户（赊账/部分收款必选）</Typography.Text>
            <div style={{ marginTop: 4, width: 200 }}>
              <Select
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="散客"
                value={customerId ?? undefined}
                onChange={(v) => setCustomerId(v ?? null)}
                options={(customerQuery.data?.list ?? []).map((c) => ({ value: c.id, label: c.name }))}
              />
            </div>
          </div>
          <div>
            <Typography.Text>支付方式</Typography.Text>
            <div style={{ marginTop: 4 }}>
              <PaySelect
                value={pay.paymentMethod}
                onChange={(v) => setPay((s) => ({ ...s, paymentMethod: v }))}
              />
            </div>
          </div>
          <div>
            <Typography.Text>实收金额</Typography.Text>
            <div style={{ marginTop: 4 }}>
              <InputNumber
                stringMode
                min="0"
                precision={2}
                value={pay.paidAmount}
                onChange={(v) => setPay((s) => ({ ...s, paidAmount: v }))}
                style={{ width: 160 }}
              />
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <Typography.Text>备注</Typography.Text>
            <div style={{ marginTop: 4 }}>
              <Input value={remark} onChange={(e) => setRemark(e.target.value)} maxLength={500} />
            </div>
          </div>
        </Space>
        <div style={{ marginTop: 16, textAlign: 'right' }}>
          <Space>
            <Button onClick={() => navigate('/sale/list')}>取消</Button>
            <Button type="primary" loading={saveMut.isPending} onClick={() => saveMut.mutate()}>
              保存
            </Button>
          </Space>
        </div>
      </Card>
    </div>
  );
}

/** 支付方式选择（局部小控件） */
function PaySelect(props: { value: string; onChange: (v: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit') => void }) {
  return (
    <Select
      style={{ width: 140 }}
      value={props.value}
      onChange={(v) => props.onChange(v as 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit')}
      options={[
        { value: 'cash', label: '现金' },
        { value: 'wechat', label: '微信' },
        { value: 'alipay', label: '支付宝' },
        { value: 'bank', label: '银行转账' },
        { value: 'credit', label: '赊账' },
      ]}
    />
  );
}
