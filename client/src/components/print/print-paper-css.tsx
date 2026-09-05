/**
 * 打印纸张公共样式（9.7 打印部署）：屏幕预览 = 白底卡片阴影；打印 = @page 自定义纸张、
 * 页边距 0、隐藏控制条。noteClass 为单据容器类名（如 delivery-note）。
 * size: delivery = 241mm×140mm 针式压感纸（送货单/退换货凭证）；a4 = A4（采购单/盘点表）。
 */
export function PrintPaperCss({
  noteClass,
  screenPadding,
  size = 'delivery',
}: {
  noteClass: string;
  screenPadding: string;
  size?: 'delivery' | 'a4';
}) {
  const [w, h] = size === 'delivery' ? ['241mm', '140mm'] : ['210mm', '297mm'];
  const boxHeight = size === 'delivery' ? `height: ${h};` : `min-height: ${h};`;
  return (
    <style>{`
      @media screen {
        .${noteClass} {
          width: ${w};
          ${boxHeight}
          margin: 16px auto;
          background: #fff;
          box-shadow: 0 1px 4px rgba(0,0,0,.2);
          padding: ${screenPadding};
          box-sizing: border-box;
          font-family: "SimSun", "宋体", serif;
        }
      }
      @media print {
        body { margin: 0; background: #fff; }
        .print-controls { display: none !important; }
        @page { size: ${w} ${h}; margin: 0; }
        .${noteClass} {
          width: ${w};
          ${boxHeight}
          padding: ${size === 'delivery' ? '4mm 6mm' : '12mm 14mm'};
          box-sizing: border-box;
          font-family: "SimSun", "宋体", serif;
        }
      }
      .${noteClass} { font-size: 12px; color: #000; }
    `}</style>
  );
}
