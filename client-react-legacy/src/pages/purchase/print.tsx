import { useRef } from 'react';
import { Button, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import html2canvas from 'html2canvas-pro';
import { useParams } from 'react-router';
import {
  PURCHASE_ORDER_STATUS_NAMES,
  type PurchaseOrderStatus,
} from '@butler/api-contracts';
import { purchaseApi } from '../../api/purchase';
import { money } from '../../utils/format';
import { usePrintOffset } from '../../hooks/use-print-offset';
import { PrintToolbar } from '../../components/print/print-toolbar';
import { PrintPaperCss } from '../../components/print/print-paper-css';

/**
 * 采购单打印 / 导出（3.2）：A4 版式，含供应商信息与明细合计；
 * 浏览器打印可"另存为 PDF"，或一键导出 PNG 长图微信发送供应商。
 */

const OFFSET_KEY = 'purchase-print-offset';

export default function PurchasePrintPage() {
  const { id } = useParams();
  const orderId = Number(id);
  const sheetRef = useRef<HTMLDivElement>(null);
  const detailQuery = useQuery({
    queryKey: ['purchase', 'detail', orderId],
    queryFn: () => purchaseApi.purchaseDetail({ id: orderId }),
  });

  const { offsetY, offsetX, setOffsetY, setOffsetX } = usePrintOffset(OFFSET_KEY);
  const d = detailQuery.data;

  async function exportPng() {
    if (!sheetRef.current || !d) return;
    const canvas = await html2canvas(sheetRef.current, { scale: 2, backgroundColor: '#ffffff' });
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${d.orderNo}.png`;
    a.click();
  }

  return (
    <div style={{ background: '#f5f5f5', minHeight: '100vh' }}>
      <PrintToolbar
        offsetY={offsetY}
        offsetX={offsetX}
        onOffsetY={setOffsetY}
        onOffsetX={setOffsetX}
        canPrint={d != null}
        onPrint={() => window.print()}
      >
        <Button icon={<DownloadOutlined />} disabled={d == null} onClick={exportPng}>
          导出长图（PNG）
        </Button>
        {d != null && (
          <Typography.Text type="secondary">
            可用浏览器打印对话框"另存为 PDF"发送供应商
          </Typography.Text>
        )}
      </PrintToolbar>

      {d != null && (
        <div
          id="purchase-sheet"
          ref={sheetRef}
          className="purchase-sheet"
          style={{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }}
        >
          <div style={{ textAlign: 'center', fontSize: 22, letterSpacing: 8, margin: '2mm 0 4mm' }}>
            采 购 单
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2mm' }}>
            <span>单号：{d.orderNo}</span>
            <span>日期：{d.orderDate}</span>
            <span>状态：{PURCHASE_ORDER_STATUS_NAMES[d.status as PurchaseOrderStatus]}</span>
          </div>
          <div style={{ marginBottom: '2mm' }}>
            供应商：{d.supplierName}
            {d.logisticsNo ? `　物流单号：${d.logisticsNo}` : ''}
            {d.expectedArrivalDate ? `　预计到货：${d.expectedArrivalDate}` : ''}
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {['#', '品名', '编码', '规格', '单位', '数量', '单价', '金额'].map((h, i) => (
                  <th
                    key={h}
                    style={{
                      border: '1px solid #000',
                      padding: '1.5mm 2mm',
                      textAlign: i === 1 || i === 3 ? 'left' : i === 0 ? 'center' : 'right',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.items!.map((it, idx) => (
                <tr key={it.id}>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'center' }}>{idx + 1}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm' }}>{it.productName}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>{it.productCode}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm' }}>{it.spec ?? '—'}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'center' }}>{it.unitName ?? '—'}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>{it.orderedQty}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>{it.unitPrice}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>{it.amount}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={7} style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right', fontWeight: 700 }}>
                  订购合计
                </td>
                <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right', fontWeight: 700 }}>
                  {money(d.totalAmount)}
                </td>
              </tr>
              <tr>
                <td colSpan={7} style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>
                  运费
                </td>
                <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>{money(d.freight)}</td>
              </tr>
            </tbody>
          </table>
          <div style={{ marginTop: '3mm' }}>
            {d.remark ? <div>备注：{d.remark}</div> : null}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8mm' }}>
              <span>制单：{d.creatorName}</span>
              <span>供应商确认（签字/盖章）：____________</span>
            </div>
          </div>
        </div>
      )}
      <PrintPaperCss noteClass="purchase-sheet" screenPadding="10mm" size="a4" />
    </div>
  );
}
