/**
 * 241mm×140mm 针式打印纸张公共样式（送货单 / 退换货凭证共用，9.7 打印部署）：
 * 屏幕预览 = 白底卡片阴影；打印 = @page 自定义纸张、页边距 0、隐藏控制条。
 * noteClass 为单据容器类名（如 delivery-note），screenPadding 为屏幕预览内边距。
 */
export function PrintPaperCss({
  noteClass,
  screenPadding,
}: {
  noteClass: string;
  screenPadding: string;
}) {
  return (
    <style>{`
      @media screen {
        .${noteClass} {
          width: 241mm;
          height: 140mm;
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
        @page { size: 241mm 140mm; margin: 0; }
        .${noteClass} {
          width: 241mm;
          height: 140mm;
          padding: 4mm 6mm;
          box-sizing: border-box;
          font-family: "SimSun", "宋体", serif;
        }
      }
      .${noteClass} { font-size: 12px; color: #000; }
    `}</style>
  );
}
