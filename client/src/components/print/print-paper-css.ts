import { defineComponent, h, type PropType } from 'vue';

/**
 * 打印纸张公共样式（9.7 打印部署）：屏幕预览 = 白底卡片阴影；打印 = @page 自定义纸张、
 * 页边距 0、隐藏控制条。noteClass 为单据容器类名（如 delivery-note）。
 * size: delivery = 241mm×140mm 针式压感纸（送货单/退换货凭证）；a4 = A4（采购单/盘点表）。
 */
export const PrintPaperCss = defineComponent({
  name: 'PrintPaperCss',
  props: {
    noteClass: { type: String, required: true },
    screenPadding: { type: String, required: true },
    size: { type: String as PropType<'delivery' | 'a4'>, default: 'delivery' },
  },
  setup(props) {
    const [w, hSize] = props.size === 'delivery' ? ['241mm', '140mm'] : ['210mm', '297mm'];
    const boxHeight = props.size === 'delivery' ? `height: ${hSize};` : `min-height: ${hSize};`;
    const css = `
      @media screen {
        .${props.noteClass} {
          width: ${w};
          ${boxHeight}
          margin: 16px auto;
          background: #fff;
          box-shadow: 0 1px 4px rgba(0,0,0,.2);
          padding: ${props.screenPadding};
          box-sizing: border-box;
          font-family: "SimSun", "宋体", serif;
        }
      }
      @media print {
        body { margin: 0; background: #fff; }
        .print-controls { display: none !important; }
        @page { size: ${w} ${h}; margin: 0; }
        .${props.noteClass} {
          width: ${w};
          ${boxHeight}
          padding: ${props.size === 'delivery' ? '4mm 6mm' : '12mm 14mm'};
          box-sizing: border-box;
          font-family: "SimSun", "宋体", serif;
        }
      }
      .${props.noteClass} { font-size: 12px; color: #000; }
    `;
    return () => h('style', css);
  },
});
