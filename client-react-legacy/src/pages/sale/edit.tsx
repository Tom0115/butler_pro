import { useEffect, useMemo, useState } from 'react';
import { App, Button, Card, Input, InputNumber, Space, Spin, Typography } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import type { ICellRendererParams, ValueGetterParams } from 'ag-grid-community';
import { useMutation, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useNavigate, useParams } from 'react-router';
import { salesApi } from '../../api/sales';
import { CustomerSelect } from '../../components/select/partner-select';
import { PaymentMethodSelect } from '../../components/select/payment-method-select';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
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

  const lineColumns: AgTableColumn<EditLine>[] = [
    {
      colId: 'product',
      headerName: '商品名称',
      flex: 1,
      minWidth: 180,
      valueGetter: (p: ValueGetterParams<EditLine>) => (p.data ? `${p.data.code} ${p.data.name}` : ''),
    },
    {
      field: 'spec',
      headerName: '规格型号',
      width: 110,
      valueFormatter: (p) => p.value ?? '—',
    },
    {
      field: 'qty',
      headerName: '数量',
      width: 100,
      cellRenderer: (p: ICellRendererParams<EditLine, string | null>) => {
        const line = p.data;
        if (!line) return null;
        return (
          <InputNumber
            stringMode
            min="0"
            precision={2}
            value={line.qty}
            onChange={(v) => patch(line.key, { qty: v })}
            style={{ width: '100%' }}
          />
        );
      },
    },
    { field: 'unitName', headerName: '单位', width: 60, valueFormatter: (p) => p.value ?? '—' },
    {
      field: 'unitPrice',
      headerName: '折后单价',
      width: 110,
      cellRenderer: (p: ICellRendererParams<EditLine, string | null>) => {
        const line = p.data;
        if (!line) return null;
        return (
          <InputNumber
            stringMode
            min="0"
            precision={2}
            value={line.unitPrice}
            onChange={(v) => patch(line.key, { unitPrice: v })}
            style={{ width: '100%' }}
          />
        );
      },
    },
    {
      field: 'discountRate',
      headerName: '折扣率',
      width: 90,
      cellRenderer: (p: ICellRendererParams<EditLine, number>) => {
        const line = p.data;
        if (!line) return null;
        return (
          <InputNumber
            min={0.01}
            max={100}
            precision={2}
            value={line.discountRate}
            onChange={(v) => patch(line.key, { discountRate: v ?? 100 })}
            style={{ width: '100%' }}
          />
        );
      },
    },
    {
      colId: 'amount',
      headerName: '金额',
      width: 110,
      cellClass: 'ag-right-aligned-cell',
      headerClass: 'ag-right-aligned-header',
      valueGetter: (p) => (p.data ? lineAmountText(p.data.unitPrice ?? '0', p.data.qty ?? '0') : '0'),
      cellRenderer: (p: ICellRendererParams<EditLine, string>) => (
        <span style={{ fontWeight: 600 }}>{money(p.value)}</span>
      ),
    },
    {
      colId: 'actions',
      headerName: '',
      width: 40,
      resizable: false,
      cellRenderer: (p: ICellRendererParams<EditLine>) => {
        const line = p.data;
        if (!line) return null;
        return (
          <Button
            type="text"
            size="small"
            danger
            icon={<DeleteOutlined />}
            onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((x) => x.key !== line.key) : prev))}
          />
        );
      },
    },
  ];

  return (
    <div style={{ maxWidth: 1100 }}>
      <Typography.Title level={4}>编辑销售单（保存后自动冲正重出）</Typography.Title>
      <AgTable<EditLine>
        rowKey="key"
        size="small"
        gridOptions={{ domLayout: 'autoHeight' }}
        columns={lineColumns}
        rowData={lines}
      />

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
              <CustomerSelect
                allowClear
                placeholder="散客"
                style={{ width: '100%' }}
                value={customerId}
                onChange={(v) => setCustomerId(v ?? null)}
              />
            </div>
          </div>
          <div>
            <Typography.Text>支付方式</Typography.Text>
            <div style={{ marginTop: 4 }}>
              <PaymentMethodSelect
                style={{ width: 140 }}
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
