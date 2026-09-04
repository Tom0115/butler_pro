import { useEffect, useState } from 'react';
import { Button, InputNumber, Space, Typography } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { saleReturnApi } from '../../api/sales';
import { toCapitalAmount } from '../../utils/capital';
import { cmpMoney } from '../../utils/money';
import { money } from '../../utils/format';

/** 退换货凭证打印（3.3）：纸张口径与送货单一致（241×140），偏移存 localStorage */
const OFFSET_KEY = 'return-print-offset';

export default function SaleReturnPrintPage() {
  const { id } = useParams();
  const returnId = Number(id);
  const detailQuery = useQuery({
    queryKey: ['sale', 'return', 'detail', returnId],
    queryFn: () => saleReturnApi.saleReturnDetail({ id: returnId }),
  });

  const [offsetY, setOffsetY] = useState(0);
  const [offsetX, setOffsetX] = useState(0);
  useEffect(() => {
    const saved = localStorage.getItem(OFFSET_KEY);
    if (saved) {
      try {
        const o = JSON.parse(saved);
        setOffsetY(o.y ?? 0);
        setOffsetX(o.x ?? 0);
      } catch {
        /* 忽略损坏的历史设置 */
      }
    }
  }, []);

  const d = detailQuery.data;
  const hasData = d != null && d.status === 'completed';
  const inItems = d?.items.filter((i) => i.direction === 'in') ?? [];
  const outItems = d?.items.filter((i) => i.direction === 'out') ?? [];

  return (
    <div style={{ background: '#f5f5f5', minHeight: '100vh' }}>
      <div className="print-controls" style={{ padding: 16, display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography.Text strong>打印偏移校准（毫米，正=下/右）：</Typography.Text>
        <Space>
          <Typography.Text>上下</Typography.Text>
          <InputNumber
            min={-20}
            max={20}
            precision={1}
            value={offsetY}
            onChange={(v) => {
              setOffsetY(v ?? 0);
              localStorage.setItem(OFFSET_KEY, JSON.stringify({ y: v ?? 0, x: offsetX }));
            }}
          />
          <Typography.Text>左右</Typography.Text>
          <InputNumber
            min={-20}
            max={20}
            precision={1}
            value={offsetX}
            onChange={(v) => {
              setOffsetX(v ?? 0);
              localStorage.setItem(OFFSET_KEY, JSON.stringify({ y: offsetY, x: v ?? 0 }));
            }}
          />
        </Space>
        <Button type="primary" icon={<PrinterOutlined />} disabled={!hasData} onClick={() => window.print()}>
          打印
        </Button>
      </div>

      {hasData && (
        <div className="return-note" style={{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }}>
          <div className="rn-title">销 售 退 换 货 凭 证</div>
          <div className="rn-meta">
            <span>单号：{d!.returnNo}</span>
            <span>日期：{d!.createdAt.slice(0, 10)}</span>
            <span>客户：{d!.customerName ?? '散客'}</span>
            <span>原销售单：{d!.salesOrderNo ?? '—'}</span>
          </div>
          <table className="rn-table">
            <thead>
              <tr>
                <th style={{ width: 30 }}>#</th>
                <th style={{ width: 50 }}>方向</th>
                <th>品名</th>
                <th style={{ width: 60 }}>数量</th>
                <th style={{ width: 70 }}>单价</th>
                <th style={{ width: 80 }}>金额</th>
              </tr>
            </thead>
            <tbody>
              {inItems.map((it, idx) => (
                <tr key={it.id}>
                  <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                  <td style={{ textAlign: 'center', color: '#c00' }}>退回</td>
                  <td>{it.productName}</td>
                  <td style={{ textAlign: 'right' }}>{it.qty}</td>
                  <td style={{ textAlign: 'right' }}>{it.unitPrice}</td>
                  <td style={{ textAlign: 'right' }}>{it.amount}</td>
                </tr>
              ))}
              {outItems.map((it, idx) => (
                <tr key={it.id}>
                  <td style={{ textAlign: 'center' }}>{inItems.length + idx + 1}</td>
                  <td style={{ textAlign: 'center' }}>换出</td>
                  <td>{it.productName}</td>
                  <td style={{ textAlign: 'right' }}>{it.qty}</td>
                  <td style={{ textAlign: 'right' }}>{it.unitPrice}</td>
                  <td style={{ textAlign: 'right' }}>{it.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="rn-amounts">
            <span>退回：{money(d!.returnAmount)}</span>
            <span>换出：{money(d!.exchangeAmount)}</span>
            <span>
              差价：{money(d!.diffAmount)}（{cmpMoney(d!.diffAmount, '0') > 0 ? '客户补收' : cmpMoney(d!.diffAmount, '0') < 0 ? d!.refundMethod === 'credit' ? '冲减应收' : '退现款' : '无需结算'}）
            </span>
          </div>
          <div className="rn-capital">差价大写：{toCapitalAmount(d!.diffAmount)}</div>
          <div className="rn-footer">
            <span>客户签字：____________</span>
            <span>经办：{d!.operatorName}</span>
          </div>
        </div>
      )}

      <style>{`
        @media screen {
          .return-note {
            width: 241mm;
            height: 140mm;
            margin: 16px auto;
            background: #fff;
            box-shadow: 0 1px 4px rgba(0,0,0,.2);
            padding: 5mm 8mm;
            box-sizing: border-box;
            font-family: "SimSun", "宋体", serif;
          }
        }
        @media print {
          body { margin: 0; background: #fff; }
          .print-controls { display: none !important; }
          @page { size: 241mm 140mm; margin: 0; }
          .return-note {
            width: 241mm;
            height: 140mm;
            padding: 4mm 6mm;
            box-sizing: border-box;
            font-family: "SimSun", "宋体", serif;
          }
        }
        .return-note { font-size: 12px; color: #000; }
        .rn-title { text-align: center; font-size: 18px; font-weight: 700; letter-spacing: 4px; margin: 2mm 0; }
        .rn-meta { display: flex; justify-content: space-between; margin-bottom: 2mm; }
        .rn-table { width: 100%; border-collapse: collapse; }
        .rn-table th, .rn-table td { border: 1px solid #000; padding: 1mm 2mm; }
        .rn-table th { font-weight: 700; text-align: center; }
        .rn-amounts { display: flex; justify-content: space-between; margin: 2mm 0; font-weight: 700; }
        .rn-capital { font-weight: 700; margin-bottom: 2mm; }
        .rn-footer { display: flex; justify-content: space-between; margin-top: 5mm; }
      `}</style>
    </div>
  );
}
