import { Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { STOCKTAKE_STATUS_NAMES, type StocktakeStatus } from '@butler/api-contracts';
import { stocktakeApi } from '../../api/inventory';
import { usePrintOffset } from '../../hooks/use-print-offset';
import { PrintToolbar } from '../../components/print/print-toolbar';
import { PrintPaperCss } from '../../components/print/print-paper-css';

/**
 * 盘点表打印（3.4，M5 遗留补齐）：A4 版式，带出账面数，实盘/差异列留白供纸面手工填写；
 * 已确认的盘点单打印后实盘/差异列为记录值。
 */

const OFFSET_KEY = 'stocktake-print-offset';

export default function StocktakePrintPage() {
  const { id } = useParams();
  const stocktakeId = Number(id);
  const detailQuery = useQuery({
    queryKey: ['inventory', 'stocktake', 'detail', stocktakeId],
    queryFn: () => stocktakeApi.stocktakeDetail({ id: stocktakeId }),
  });

  const { offsetY, offsetX, setOffsetY, setOffsetX } = usePrintOffset(OFFSET_KEY);
  const d = detailQuery.data;
  const hasData = d != null && d.status !== 'cancelled';
  const blank = d?.status === 'draft' && d.items?.every((i) => i.actualQty == null);

  return (
    <div style={{ background: '#f5f5f5', minHeight: '100vh' }}>
      <PrintToolbar
        offsetY={offsetY}
        offsetX={offsetX}
        onOffsetY={setOffsetY}
        onOffsetX={setOffsetX}
        canPrint={hasData}
        onPrint={() => window.print()}
      >
        {d && d.status === 'cancelled' && <Typography.Text type="danger">已作废的盘点单不可打印</Typography.Text>}
        {blank && <Typography.Text type="secondary">实盘/差异列留白，打印后纸面手工填写</Typography.Text>}
      </PrintToolbar>

      {hasData && (
        <div className="stocktake-sheet" style={{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }}>
          <div style={{ textAlign: 'center', fontSize: 22, letterSpacing: 8, margin: '2mm 0 4mm' }}>
            库 存 盘 点 表
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2mm' }}>
            <span>单号：{d!.stocktakeNo}</span>
            <span>状态：{STOCKTAKE_STATUS_NAMES[d!.status as StocktakeStatus]}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2mm' }}>
            <span>制表：{d!.operatorName}</span>
            <span>创建时间：{d!.createdAt}</span>
            <span>盘点日期：____________</span>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {['编码', '品名', '单位', '账面数', '实盘数', '差异'].map((h) => (
                  <th
                    key={h}
                    style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'left' }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d!.items!.map((i) => (
                <tr key={i.id}>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm' }}>{i.productCode}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm' }}>
                    {i.productName}
                    {i.unitName ? `（${i.unitName}）` : ''}
                  </td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>{i.bookQty}</td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>
                    {i.actualQty ?? ''}
                  </td>
                  <td style={{ border: '1px solid #000', padding: '1.5mm 2mm', textAlign: 'right' }}>
                    {i.diffQty ?? ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: '3mm' }}>
            {d!.remark ? <div>备注：{d!.remark}</div> : null}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8mm' }}>
              <span>盘点人：____________</span>
              <span>监盘人：____________</span>
            </div>
          </div>
        </div>
      )}
      <PrintPaperCss noteClass="stocktake-sheet" screenPadding="10mm" size="a4" />
    </div>
  );
}
