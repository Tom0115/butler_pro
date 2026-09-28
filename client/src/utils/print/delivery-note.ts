import type { SalesOrderDto } from '@butler/api-contracts';
import { PAYMENT_METHOD_NAMES } from '@butler/api-contracts';
import { toCapitalAmount } from '@/utils/capital';
import { money } from '@/utils/format';
import { cmpMoney, sumText } from '@/utils/money';
import type { ClodopInstance } from './clodop';

// 送货单 C-Lodop 代码模板（2026-09-28）：与 Print.vue（浏览器打印降级渲染器）同内容同口径——
// 241×140 单页、二联由压感纸物理完成；标题/meta/明细表/合计（优惠三段/大写）/签字脚注。
// 模板只消费 salesDetail DTO（canonical），格式化口径（money/大写/优惠三段）与 Print.vue 逐字对齐。
// 偏移校准与浏览器打印共用同一份 localStorage 值（print.ts 读取后传入）：正 = 下/右，
// 实现为全部坐标的平移变换（不依赖引擎专有偏移 API，行为自包含可推理）。

// 发卡授权占位：购得授权后填入四段值（部署文档 deployment.md 打印节）
const LICENSE: [string, string, string, string] = ['', '', '', ''];

const PAGE_W_MM = 241;
const PAGE_H_MM = 140;
const MARGIN_X_MM = 8;

// 坐标平移：偏移施加到每个元素的 top/left（mm）
function withOffset(x: number, y: number, ox: number, oy: number): { top: string; left: string } {
  return { top: `${y + oy}mm`, left: `${x + ox}mm` };
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 行式明细：内联样式 HTML 表（ADD_PRINT_TABLE 按内容自然撑高，7 列与 Print.vue 同）
function lineTableHtml(d: SalesOrderDto): string {
  const rows = (d.items ?? [])
    .map(
      (it, idx) =>
        `<tr><td class="c">${idx + 1}</td><td>${esc(it.productName)}</td><td>${esc(it.spec ?? '')}</td>` +
        `<td class="c">${esc(it.unitName ?? '')}</td><td class="r">${esc(it.qty)}</td>` +
        `<td class="r">${esc(it.unitPrice)}</td><td class="r">${esc(it.amount)}</td></tr>`,
    )
    .join('');
  return (
    '<table style="width:100%;border-collapse:collapse;font-family:宋体;font-size:10pt">' +
    '<tr><th class="c" style="width:8mm">#</th><th style="text-align:left">品名</th>' +
    '<th style="width:28mm">规格</th><th class="c" style="width:14mm">单位</th>' +
    '<th class="r" style="width:18mm">数量</th><th class="r" style="width:20mm">单价</th>' +
    '<th class="r" style="width:24mm">金额</th></tr>' +
    rows +
    '</table>' +
    // ADD_PRINT_TABLE 的表格线用其 TH/TD 边框参数（0=无边框 1=有）配 style 内联兜底：
    // 统一走 style 内联（border 每 td/th），避免两套描线来源
    '<style>th,td{border:1px solid #000;padding:1mm 1.5mm}th{font-weight:700}.c{text-align:center}.r{text-align:right}</style>'
  );
}

// 组装打印任务（在传入实例上执行；纯过程，坐标即版面）
export function buildDeliveryNoteTask(
  lodop: ClodopInstance,
  d: SalesOrderDto,
  offset: { x: number; y: number },
): void {
  const ox = offset.x;
  const oy = offset.y;
  const bodyW = PAGE_W_MM - MARGIN_X_MM * 2;

  lodop.PRINT_INIT(`送货单 ${d.orderNo}`);
  if (LICENSE.some((v) => v !== '')) lodop.SET_LICENSES(...LICENSE);
  lodop.SET_PRINT_PAGESIZE(1, `${PAGE_W_MM}mm`, `${PAGE_H_MM}mm`, '送货单 241x140');

  // 标题
  lodop.SET_PRINT_STYLE('FontName', '宋体');
  lodop.SET_PRINT_STYLE('FontSize', 18);
  lodop.SET_PRINT_STYLE('Bold', 1);
  let pos = withOffset(MARGIN_X_MM, 4, ox, oy);
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW}mm`, '9mm', '送　货　单');
  lodop.SET_PRINT_STYLE('Bold', 0);
  lodop.SET_PRINT_STYLE('FontSize', 10);

  // meta 行：单号 / 日期 / 客户（一段文本三段空格分隔——与 Print.vue 同信息密度）
  pos = withOffset(MARGIN_X_MM, 14, ox, oy);
  const meta = `单号：${d.orderNo}　　日期：${d.saleDate}　　客户：${d.customerName ?? '散客'}`;
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW}mm`, '6mm', meta);

  // 明细表（表体从 21mm 起，高度给到合计线之前；行多时 Lodop 表格自动截断到高度内）
  pos = withOffset(MARGIN_X_MM, 21, ox, oy);
  lodop.ADD_PRINT_TABLE(pos.top, pos.left, `${bodyW}mm`, '94mm', lineTableHtml(d));

  // 合计行：有整单优惠三段（货款合计→优惠→应收）、无优惠单段；大写按应收（D8 同口径）
  lodop.SET_PRINT_STYLE('Bold', 1);
  pos = withOffset(MARGIN_X_MM, 116, ox, oy);
  const totalLeft =
    cmpMoney(d.discountAmount, '0') > 0
      ? `货款合计：${money(sumText(d.totalAmount, d.discountAmount))}　优惠：-${money(d.discountAmount)}　应收：${money(d.totalAmount)}`
      : `合计金额：${money(d.totalAmount)}`;
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW * 0.62}mm`, '6mm', totalLeft);
  pos = withOffset(PAGE_W_MM - MARGIN_X_MM - bodyW * 0.38, 116, ox, oy);
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW * 0.38}mm`, '6mm', `大写：${toCapitalAmount(d.totalAmount)}`);

  // 脚注：签字位 / 结算方式 / 制单
  lodop.SET_PRINT_STYLE('Bold', 0);
  pos = withOffset(MARGIN_X_MM, 126, ox, oy);
  const footer = `经手人签字：______________　　结算方式：${PAYMENT_METHOD_NAMES[d.paymentMethod]}　　制单：${d.creatorName}`;
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW}mm`, '6mm', footer);
}
