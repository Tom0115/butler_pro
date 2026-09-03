import { useEffect, useState } from 'react';
import { Button, InputNumber, Space, Typography } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { PAYMENT_METHOD_NAMES, SALES_ORDER_STATUS_NAMES } from '@butler/api-contracts';
import { salesApi } from '../../api/sales';
import { toCapitalAmount } from '../../utils/capital';
import { money } from '../../utils/format';

/**
 * 送货单打印（3.3）：二联二等分压感纸 241mm×140mm，浏览器打印（@page 自定义纸张，
 * 页边距 0），支持上下/左右偏移微调（存 localStorage）。二次击打由打印机完成。
 * 打开自动弹出打印对话框；未出库的单据不可打印。
 */

const OFFSET_KEY = 'delivery-print-offset';

export default function SalePrintPage() {
  const { id } = useParams();
  const orderId = Number(id);
  const detailQuery = useQuery({
    queryKey: ['sale', 'detail', orderId],
    queryFn: () => salesApi.salesDetail({ id: orderId }),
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

  function saveOffset(y: number, x: number) {
    localStorage.setItem(OFFSET_KEY, JSON.stringify({ y, x }));
  }

  function doPrint() {
    window.print();
  }

  const d = detailQuery.data;
  const hasData = d != null && d.status === 'completed';

  return (
    <div style={{ background: '#f5f5f5', minHeight: '100vh' }}>
      {/* 打印控制条（仅屏幕显示） */}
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
              saveOffset(v ?? 0, offsetX);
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
              saveOffset(offsetY, v ?? 0);
            }}
          />
        </Space>
        <Button type="primary" icon={<PrinterOutlined />} disabled={!hasData} onClick={doPrint}>
          打印
        </Button>
        {d && d.status !== 'completed' && (
          <Typography.Text type="danger">仅已出库单据可打印（当前：{SALES_ORDER_STATUS_NAMES[d.status]}）</Typography.Text>
        )}
      </div>

      {/* 送货单（241×140，打印区） */}
      {hasData && (
        <div
          className="delivery-note"
          style={{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }}
        >
          <div className="dn-title">送 货 单</div>
          <div className="dn-meta">
            <span>单号：{d!.orderNo}</span>
            <span>日期：{d!.saleDate}</span>
            <span>客户：{d!.customerName ?? '散客'}</span>
          </div>
          <table className="dn-table">
            <thead>
              <tr>
                <th style={{ width: 30 }}>#</th>
                <th>品名</th>
                <th style={{ width: 80 }}>规格</th>
                <th style={{ width: 40 }}>单位</th>
                <th style={{ width: 60 }}>数量</th>
                <th style={{ width: 70 }}>单价</th>
                <th style={{ width: 80 }}>金额</th>
              </tr>
            </thead>
            <tbody>
              {(d!.items ?? []).map((it, idx) => (
                <tr key={it.id}>
                  <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                  <td>{it.productName}</td>
                  <td>{it.spec ?? ''}</td>
                  <td>{it.unitName ?? ''}</td>
                  <td style={{ textAlign: 'right' }}>{it.qty}</td>
                  <td style={{ textAlign: 'right' }}>{it.unitPrice.toFixed(2)}</td>
                  <td style={{ textAlign: 'right' }}>{it.amount.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="dn-total">
            <span>合计金额：{money(d!.totalAmount)}</span>
            <span>大写：{toCapitalAmount(d!.totalAmount)}</span>
          </div>
          <div className="dn-footer">
            <span>经手人签字：____________</span>
            <span>结算方式：{PAYMENT_METHOD_NAMES[d!.paymentMethod]}</span>
            <span>制单：{d!.creatorName}</span>
          </div>
        </div>
      )}

      <style>{`
        @media screen {
          .delivery-note {
            width: 241mm;
            height: 140mm;
            margin: 16px auto;
            background: #fff;
            box-shadow: 0 1px 4px rgba(0,0,0,.2);
            padding: 6mm 8mm;
            box-sizing: border-box;
            font-family: "SimSun", "宋体", serif;
          }
        }
        @media print {
          body { margin: 0; background: #fff; }
          .print-controls { display: none !important; }
          @page { size: 241mm 140mm; margin: 0; }
          .delivery-note {
            width: 241mm;
            height: 140mm;
            padding: 4mm 6mm;
            box-sizing: border-box;
            font-family: "SimSun", "宋体", serif;
          }
        }
        .delivery-note { font-size: 12px; color: #000; }
        .dn-title { text-align: center; font-size: 20px; font-weight: 700; letter-spacing: 8px; margin: 2mm 0; }
        .dn-meta { display: flex; justify-content: space-between; margin-bottom: 2mm; }
        .dn-table { width: 100%; border-collapse: collapse; }
        .dn-table th, .dn-table td { border: 1px solid #000; padding: 1mm 2mm; }
        .dn-table th { background: none; font-weight: 700; text-align: center; }
        .dn-total { display: flex; justify-content: space-between; margin: 2mm 0; font-weight: 700; }
        .dn-footer { display: flex; justify-content: space-between; margin-top: 6mm; }
      `}</style>
    </div>
  );
}
