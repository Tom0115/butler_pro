import { useEffect, useMemo, useState } from 'react';
import { App, Button, Card, Input, InputNumber, Space, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router';
import { purchaseApi } from '../../api/purchase';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { money } from '../../utils/format';
import { cmpMoney, lineAmountText, subText, sumText } from '../../utils/money';

/**
 * 货到入库确认页（3.2）：
 * 带出原单明细，默认实收 = 剩余未收数量、实收单价默认原订购单价；
 * 实收数量/单价可改（允许超收赠品、到货议价）；本批运费按实收金额比例摊入成本（A6）。
 * 确认动作（服务端单事务）：加库存 + 重算移动加权均价 + 最近进价/默认供应商联动。
 * 金额/数量（9.10 string 模式）：行状态与提交均为 canonical 文本。
 */

interface ConfirmRow {
  itemId: number;
  productId: number;
  productName: string;
  spec: string | null;
  unitName: string | null;
  orderedQty: string;
  receivedQty: string;
  lastRecvQty: string; // 本次实收（可编辑，canonical 文本）
  lastRecvPrice: string; // 本次实收单价（可编辑）
}

export default function PurchaseConfirmPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { id } = useParams();
  const orderId = Number(id);
  const [rows, setRows] = useState<ConfirmRow[]>([]);
  const [freight, setFreight] = useState('0');
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['purchase', 'detail', orderId],
    queryFn: () => purchaseApi.purchaseDetail({ id: orderId }),
  });

  useEffect(() => {
    const d = detailQuery.data;
    if (!d) return;
    setRows(
      (d.items ?? []).map((it) => ({
        itemId: it.id,
        productId: it.productId,
        productName: it.productName,
        spec: it.spec,
        unitName: it.unitName,
        orderedQty: it.orderedQty,
        receivedQty: it.receivedQty,
        lastRecvQty: (() => {
          const remain = subText(it.orderedQty, it.receivedQty);
          return cmpMoney(remain, '0') > 0 ? remain : '0';
        })(),
        lastRecvPrice: it.unitPrice,
      })),
    );
  }, [detailQuery.data]);

  function patch(itemId: number, part: Partial<ConfirmRow>) {
    setRows((prev) => prev.map((r) => (r.itemId === itemId ? { ...r, ...part } : r)));
  }

  // 预览：行金额与合计（仅展示，与服务端 lineAmount/add 同口径，以落库为准）
  const subtotal = useMemo(
    () => sumText(...rows.map((r) => lineAmountText(r.lastRecvPrice, r.lastRecvQty))),
    [rows],
  );
  const total = sumText(subtotal, freight);

  async function submit() {
    const items = rows
      .filter((r) => cmpMoney(r.lastRecvQty, '0') > 0)
      .map((r) => ({ itemId: r.itemId, receivedQty: r.lastRecvQty, unitPrice: r.lastRecvPrice }));
    if (items.length === 0) {
      message.warning('本次实收数量全为 0，无需确认');
      return;
    }
    setSubmitting(true);
    try {
      const { receiptNo } = await purchaseApi.confirmReceipt({
        purchaseOrderId: orderId,
        freight,
        remark: remark.trim() || null,
        items,
      });
      message.success(`入库成功（${receiptNo}）`);
      navigate('/purchase/list');
    } finally {
      setSubmitting(false);
    }
  }

  const columns: AgTableColumn<ConfirmRow>[] = [
    {
      field: 'productName',
      headerName: '商品',
      flex: 1,
      minWidth: 160,
      tooltipField: 'productName',
    },
    {
      colId: 'ordered',
      headerName: '订购 / 已收',
      width: 120,
      valueGetter: (p) => (p.data ? `${p.data.orderedQty} / ${p.data.receivedQty}` : ''),
    },
    {
      field: 'lastRecvQty',
      headerName: '本次实收',
      width: 150,
      cellRenderer: (p: ICellRendererParams<ConfirmRow, string>) => {
        const row = p.data;
        if (!row) return null;
        return (
          <InputNumber
            stringMode
            min="0"
            precision={2}
            value={row.lastRecvQty}
            onChange={(v) => patch(row.itemId, { lastRecvQty: v ?? '0' })}
            style={{ width: 120 }}
          />
        );
      },
    },
    {
      field: 'lastRecvPrice',
      headerName: '实收单价',
      width: 150,
      cellRenderer: (p: ICellRendererParams<ConfirmRow, string>) => {
        const row = p.data;
        if (!row) return null;
        return (
          <InputNumber
            stringMode
            min="0"
            precision={2}
            value={row.lastRecvPrice}
            onChange={(v) => patch(row.itemId, { lastRecvPrice: v ?? '0' })}
            style={{ width: 120 }}
          />
        );
      },
    },
    {
      colId: 'amount',
      headerName: '行金额',
      width: 110,
      valueGetter: (p) => (p.data ? lineAmountText(p.data.lastRecvPrice, p.data.lastRecvQty) : '0'),
      valueFormatter: (p) => money(p.value),
    },
  ];

  return (
    <div style={{ maxWidth: 980 }}>
      <Typography.Title level={4}>货到入库确认</Typography.Title>
      <Typography.Paragraph type="secondary">
        确认后：按实收数量加库存、按实收单价与运费摊入重算移动加权均价、更新该供应商为本批商品默认供应商。
      </Typography.Paragraph>

      <AgTable<ConfirmRow>
        rowKey="itemId"
        size="small"
        gridOptions={{ domLayout: 'autoHeight' }}
        columns={columns}
        rowData={rows}
        loading={detailQuery.isFetching}
      />
      <div style={{ marginTop: 8, display: 'flex', justifyContent: 'flex-end' }}>
        <Space size={24}>
          <span>
            本批实收金额：<Typography.Text strong>{money(subtotal)}</Typography.Text>
          </span>
        </Space>
      </div>

      <Card size="small" style={{ marginTop: 16 }}>
        <Space size={24} wrap align="start">
          <div>
            <Typography.Text>本批运费（按实收金额比例摊入成本）</Typography.Text>
            <div style={{ marginTop: 4 }}>
              <InputNumber stringMode min="0" precision={2} value={freight} onChange={(v) => setFreight(v ?? '0')} style={{ width: 160 }} />
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 260 }}>
            <Typography.Text>备注</Typography.Text>
            <div style={{ marginTop: 4 }}>
              <Input.TextArea
                rows={2}
                maxLength={500}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="选填（如：少发 2 件已扣、赠品 1 件）"
              />
            </div>
          </div>
        </Space>
        <div style={{ marginTop: 16, textAlign: 'right' }}>
          <Space>
            <Button onClick={() => navigate('/purchase/list')}>返回</Button>
            <Button type="primary" loading={submitting} onClick={submit}>
              确认入库（合计 {money(total)}）
            </Button>
          </Space>
        </div>
      </Card>
    </div>
  );
}
