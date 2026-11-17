import type { SaleReturnDto } from '@butler/api-contracts';
import { toCapitalAmount } from '@/utils/capital';
import { cmpMoney, sumText } from '@/utils/money';
import { money } from '@/utils/format';
import type { ClodopInstance } from './clodop';

// 退货凭证 C-Lodop 代码模板（2026-10-10，对齐送货单双引擎架构）：与 PrintReturn.vue
//（浏览器打印降级渲染器）同内容同口径——241×140 单页；标题/meta/明细表/退款合计
//（含税额拆分）/大写/签字脚注。模板只消费 saleReturnDetail DTO（canonical），格式化
// 口径与 PrintReturn.vue 逐字对齐。偏移校准与浏览器打印共用 'return-print-offset'
//（print.ts 读取后传入）：正 = 下/右，实现为全部坐标的平移变换。

// 发卡授权占位：购得授权后填入四段值（部署文档 deployment.md 打印节；与送货单同 LICENSE）
const LICENSE: [string, string, string, string] = ['', '', '', ''];

const PAGE_W_MM = 241;
const PAGE_H_MM = 140;
const MARGIN_X_MM = 8;

function withOffset(x: number, y: number, ox: number, oy: number): { top: string; left: string } {
  return { top: `${y + oy}mm`, left: `${x + ox}mm` };
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 行式明细（与 PrintReturn.vue 同 5 列）：品名 = 行快照名称 + 规格并列
function lineTableHtml(d: SaleReturnDto): string {
  const rows = d.items
    .map(
      (it, idx) =>
        `<tr><td class="c">${idx + 1}</td><td>${esc(it.productName)}${it.spec ? `（${esc(it.spec)}）` : ''}</td>` +
        `<td class="r">${esc(it.qty)}</td><td class="r">${esc(it.finalUnitPrice)}</td><td class="r">${esc(it.lineAmount)}</td></tr>`,
    )
    .join('');
  return (
    '<table style="width:100%;border-collapse:collapse;font-family:宋体;font-size:10pt">' +
    '<tr><th class="c" style="width:8mm">#</th><th style="text-align:left">品名</th>' +
    '<th class="r" style="width:20mm">数量</th><th class="r" style="width:24mm">单价</th>' +
    '<th class="r" style="width:26mm">金额</th></tr>' +
    rows +
    '</table>' +
    '<style>th,td{border:1px solid #000;padding:1mm 1.5mm}th{font-weight:700}.c{text-align:center}.r{text-align:right}</style>'
  );
}

// 组装打印任务（在传入实例上执行；纯过程，坐标即版面）
export function buildReturnNoteTask(
  lodop: ClodopInstance,
  d: SaleReturnDto,
  offset: { x: number; y: number },
): void {
  const ox = offset.x;
  const oy = offset.y;
  const bodyW = PAGE_W_MM - MARGIN_X_MM * 2;

  lodop.PRINT_INIT(`退货凭证 ${d.returnNo}`);
  if (LICENSE.some((v) => v !== '')) lodop.SET_LICENSES(...LICENSE);
  lodop.SET_PRINT_PAGESIZE(1, `${PAGE_W_MM}mm`, `${PAGE_H_MM}mm`, '退货凭证 241x140');

  // 标题
  lodop.SET_PRINT_STYLE('FontName', '宋体');
  lodop.SET_PRINT_STYLE('FontSize', 18);
  lodop.SET_PRINT_STYLE('Bold', 1);
  let pos = withOffset(MARGIN_X_MM, 4, ox, oy);
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW}mm`, '9mm', '销 售 退 货 凭 证');
  lodop.SET_PRINT_STYLE('Bold', 0);
  lodop.SET_PRINT_STYLE('FontSize', 10);

  // meta 行：单号 / 日期 / 客户 / 原销售单（与 PrintReturn.vue 同信息密度）
  pos = withOffset(MARGIN_X_MM, 14, ox, oy);
  const meta = `单号：${d.returnNo}　　日期：${d.returnDate}　　客户：${d.customerName ?? '散客'}　　原单：${d.salesOrderNo ?? '—'}`;
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW}mm`, '6mm', meta);

  // 明细表（表体从 21mm 起，行多时 Lodop 表格自动截断到高度内）
  pos = withOffset(MARGIN_X_MM, 21, ox, oy);
  lodop.ADD_PRINT_TABLE(pos.top, pos.left, `${bodyW}mm`, '94mm', lineTableHtml(d));

  // 合计行：退款大字（价税合计口径）+ 其中税额仅含税时现；大写按退款金额
  const taxTotal = sumText(...d.items.map((i) => i.taxAmount));
  const hasTax = cmpMoney(taxTotal, '0') > 0;
  lodop.SET_PRINT_STYLE('Bold', 1);
  pos = withOffset(MARGIN_X_MM, 116, ox, oy);
  const totalLeft = hasTax
    ? `退款：${money(d.returnAmount)}　其中税额：${money(taxTotal)}`
    : `退款金额：${money(d.returnAmount)}`;
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW * 0.55}mm`, '6mm', totalLeft);
  pos = withOffset(PAGE_W_MM - MARGIN_X_MM - bodyW * 0.45, 116, ox, oy);
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW * 0.45}mm`, '6mm', `大写：${toCapitalAmount(d.returnAmount)}`);

  // 脚注：客户签字 / 经办（与 PrintReturn.vue 同款）
  lodop.SET_PRINT_STYLE('Bold', 0);
  pos = withOffset(MARGIN_X_MM, 126, ox, oy);
  const footer = `客户签字：______________　　经办：${d.operatorName}`;
  lodop.ADD_PRINT_TEXT(pos.top, pos.left, `${bodyW}mm`, '6mm', footer);
}
