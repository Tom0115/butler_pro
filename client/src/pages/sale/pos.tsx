import { useMemo, useRef, useState } from 'react';
import {
  App,
  AutoComplete,
  Button,
  Card,
  Input,
  InputNumber,
  Select,
  Space,
  Typography,
} from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router';
import { partnerApi, productApi } from '../../api/product';
import { salesApi } from '../../api/sales';import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import {
  cmpMoney,
  discountPriceText,
  discountRateOf,
  lineAmountText,
  moneyText,
  sumText,
} from '../../utils/money';

/**
 * 销售开单（3.3，最高频页面）——手写单据式行内交互：
 * 行 = 商品名称(搜索格) / 规格型号 / 数量 / 单位 / 单价 / 折扣率 / 折后单价 / 金额。
 * 第一个格子输入回车选中商品 → 自动填充规格/单位/单价，焦点跳数量；
 * 折扣率改动 → 折后单价 = round2(单价 × 折扣率/100)（discountPriceText 同口径）；
 * 折后单价可直改（抹零）。行金额/合计本地预览，以服务端落库为准（9.10）。
 * 金额/数量（9.10 string 模式）：行状态与提交 body 均为 canonical 文本，
 * InputNumber 全部 stringMode；折扣率是比率保持 number。
 */

interface PosLine {
  key: number;
  productId?: number;
  name?: string;
  code?: string;
  spec?: string | null;
  unitName?: string | null;
  /** 商品档案售价（折扣基准，canonical 文本） */
  listPrice: string;
  qty: string | null;
  /** 折后成交单价（canonical 文本） */
  unitPrice: string | null;
  discountRate: number;
}

interface PayForm {
  customerId?: number | null;
  paymentMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
  paidAmount?: string | null;
}

let lineKeySeq = 1;
const emptyLine = (): PosLine => ({ key: lineKeySeq++, listPrice: '0', qty: null, unitPrice: null, discountRate: 100 });

export default function SalePosPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();

  const [lines, setLines] = useState<PosLine[]>([emptyLine()]);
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
  const customerQuery = useQuery({
    queryKey: ['partner', 'customer', 'options'],
    queryFn: () => partnerApi.customerList({ page: 1, pageSize: 100 }),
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

  const qtyRefs = useRef(new Map<number, { focus: () => void }>());

  function patch(key: number, part: Partial<PosLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...part } : l)));
  }

  /** 选中商品：填充行 + 非末行时不动 / 末行时追加新空行 + 焦点跳数量 */
  function pickProduct(key: number, productId: number) {
    const p = productById.get(productId);
    if (!p) return;
    setLines((prev) => {
      const next = prev.map((l) =>
        l.key === key
          ? {
              ...l,
              productId,
              name: p.name,
              code: p.code,
              spec: p.spec,
              unitName: p.unitName,
              listPrice: p.salePrice,
              unitPrice: l.unitPrice ?? p.salePrice,
              qty: l.qty ?? '1',
            }
          : l,
      );
      const isLast = next[next.length - 1]?.key === key;
      if (isLast) next.push(emptyLine());
      return next;
    });
    setTimeout(() => qtyRefs.current.get(key)?.focus(), 0);
  }

  /** 折扣率改动 → 折后单价（与服务端 applyDiscountRate 同口径） */
  function onRateChange(key: number, listPrice: string, rate: number | null) {
    const r = rate == null ? 100 : rate;
    const hasPrice = cmpMoney(listPrice, 0) > 0;
    const discounted = hasPrice ? discountPriceText(listPrice, r) : '0';
    patch(key, { discountRate: r, unitPrice: discounted });
  }

  /** 折后单价直改（抹零）→ 反算折扣率仅作显示 */
  function onUnitPriceChange(key: number, listPrice: string, price: string | null) {
    const rate = price != null && cmpMoney(listPrice, 0) > 0 ? discountRateOf(listPrice, price) : 100;
    patch(key, { unitPrice: price, discountRate: rate });
  }

  function removeLine(key: number) {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  }

  const filled = lines.filter((l) => l.productId != null && cmpMoney(l.qty ?? '0', '0') > 0);
  const totalPreview = sumText(...filled.map((l) => lineAmountText(l.unitPrice ?? '0', l.qty ?? '0')));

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
      setLines([emptyLine()]);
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
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '2px solid #f0f0f0' }}>
            <th style={{ padding: '6px 4px', width: 300 }}>商品名称（输入回车选中）</th>
            <th style={{ padding: '6px 4px', width: 110 }}>规格型号</th>
            <th style={{ padding: '6px 4px', width: 100 }}>数量</th>
            <th style={{ padding: '6px 4px', width: 60 }}>单位</th>
            <th style={{ padding: '6px 4px', width: 110 }}>单价</th>
            <th style={{ padding: '6px 4px', width: 90 }}>折扣率</th>
            <th style={{ padding: '6px 4px', width: 110 }}>折后单价</th>
            <th style={{ padding: '6px 4px', width: 110, textAlign: 'right' }}>金额</th>
            <th style={{ width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const amount = l.productId != null ? lineAmountText(l.unitPrice ?? '0', l.qty ?? '0') : '0.00';
            return (
              <tr key={l.key} style={{ borderBottom: '1px solid #f5f5f5' }}>
                <td style={{ padding: '4px' }}>
                  <AutoComplete
                    style={{ width: '100%' }}
                    value={l.productId != null ? `${l.code} ${l.name}` : undefined}
                    options={productOptions}
                    onSearch={(t) => {
                      setProductSearch(t);
                      if (l.productId != null) patch(l.key, { productId: undefined });
                    }}
                    onSelect={(v) => pickProduct(l.key, Number(v))}
                    onFocus={() => setProductSearch('')}
                  />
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
                    value={cmpMoney(l.listPrice, 0) === 0 ? null : l.listPrice}
                    onChange={(v) =>
                      patch(l.key, {
                        listPrice: v ?? '0',
                        unitPrice: discountPriceText(v ?? '0', l.discountRate),
                      })
                    }
                    style={{ width: '100%' }}
                  />
                </td>
                <td style={{ padding: '4px' }}>
                  <InputNumber
                    min={0.01}
                    max={100}
                    precision={2}
                    value={l.discountRate}
                    onChange={(v) => onRateChange(l.key, l.listPrice, v)}
                    style={{ width: '100%' }}
                  />
                </td>
                <td style={{ padding: '4px' }}>
                  <InputNumber
                    stringMode
                    min="0"
                    precision={2}
                    value={l.unitPrice}
                    onChange={(v) => onUnitPriceChange(l.key, l.listPrice, v)}
                    style={{ width: '100%' }}
                  />
                </td>
                <td style={{ padding: '4px', textAlign: 'right', fontWeight: 600 }}>{money(amount)}</td>
                <td style={{ textAlign: 'center' }}>
                  <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => removeLine(l.key)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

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
              <Select
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="散客"
                style={{ width: '100%' }}
                value={pay.customerId ?? undefined}
                onChange={(v) => setPay((s) => ({ ...s, customerId: v ?? null }))}
                options={(customerQuery.data?.list ?? []).map((c) => ({ value: c.id, label: c.name }))}
              />
            </div>
          </div>
          <div>
            <Typography.Text>支付方式</Typography.Text>
            <div style={{ marginTop: 4, width: 140 }}>
              <Select
                style={{ width: '100%' }}
                value={pay.paymentMethod}
                onChange={(v) => setPay((s) => ({ ...s, paymentMethod: v }))}
                options={[
                  { value: 'cash', label: '现金' },
                  { value: 'wechat', label: '微信' },
                  { value: 'alipay', label: '支付宝' },
                  { value: 'bank', label: '银行转账' },
                  { value: 'credit', label: '赊账' },
                ]}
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
