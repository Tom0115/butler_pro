import {
  SALES_ORDER_STATUS_NAMES,
  type SalesOrderDto,
} from '@butler/api-contracts';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import { money } from '@/utils/format';
import { sumText } from '@/utils/money';
import { SALES_STATUS_COLOR, statusTag, type StatusTone } from '@/utils/status-color';

/**
 * 销售单列表的列定义与单元格取值（自 sale/List.vue 抽出，2026-10-24）。
 *
 * 分三块：`saleListColumns`（静态列定义，无响应式依赖，故用常量而非 computed）、
 * `invoiceViewOf`/`statusViewOf`（模板 slot 与导出共用的取值，凡两处以上取同一个值
 * 都走这里，避免 tag 与导出文案分叉）、`exportCellText`（导出单元格，金额出数值便于
 * 在 Excel 里直接加总）。
 */

// 开票 slot 取值（2026-10-08 标记终版）：未开票 灰 / 已开票 绿
export function invoiceViewOf(row: ProRow): { kind: 'none' | 'invoiced' } {
  const r = row as SalesOrderDto;
  if (r.invoiceStatus === 'invoiced') return { kind: 'invoiced' };
  return { kind: 'none' };
}

export function statusViewOf(row: ProRow): { type: StatusTone; text: string } {
  const v = (row as SalesOrderDto).status;
  return statusTag(v, SALES_STATUS_COLOR, SALES_ORDER_STATUS_NAMES);
}

// 金额列出数值：totalAmount 应收 / grossAmount 折前 / discountAmount 优惠
const AMOUNT_KEYS = new Set(['totalAmount', 'grossAmount', 'discountAmount']);

export function exportCellText(
  row: ProRow,
  col: { key: string; format?: (row: ProRow) => string },
): string | number {
  const r = row as SalesOrderDto;
  if (AMOUNT_KEYS.has(col.key)) {
    if (col.key === 'grossAmount')
      return Number(sumText(r.totalAmount, r.discountAmount).replace(/[^\d.-]/g, ''));
    return Number(String(r[col.key as keyof SalesOrderDto] ?? '0'));
  }
  if (col.key === 'orderNo') return r.orderNo;
  if (col.key === 'status') return statusViewOf(row).text;
  if (col.key === 'invoiceStatus') {
    const v = invoiceViewOf(row);
    if (v.kind === 'invoiced') return '已开票';
    return '未开票';
  }
  if (col.format) return col.format(row);
  return String(r[col.key as keyof SalesOrderDto] ?? '');
}

// 列序（2026-10-16 用户定稿）：身份三件套（单号/日期/客户）→ 钱（应收+折前/优惠）→
// 跟进状态（状态/开票/打印）→ 经手与便签（业务员/制单时间/备注）→ 操作。销售日期
// 紧跟单号：列表按日期倒序排，日期是浏览主轴
export const saleListColumns: ProColumn[] = [
  { key: 'orderNo', title: '单号', width: 160, slot: 'orderNo' },
  { key: 'saleDate', title: '销售日期', width: 110 },
  // 制单时间（2026-10-08 定稿：出库时间列退役——两态化后 completedAt ≡ createdAt 恒同刻，
  // 展示二选一留系统事实源；completedAt 底层字段留档不删）——时间族与销售日期相邻
  {
    key: 'createdAt',
    title: '制单时间',
    width: 150,
    defaultHidden: true,
    format: (row) => String((row as SalesOrderDto).createdAt ?? ''),
  },
  {
    key: 'customerName',
    title: '客户',
    width: 140,
    format: (row) => String(row.customerName ?? '散客'),
  },
  // 金额三连：应收 = 折后净额（现结即实收口径，赊账计往来余额）；折前 = 应收 +
  // 优惠（契约口径 totalAmount + discountAmount，展示层派生）；优惠 = 整单优惠存档
  // （抹零/砍价让利）。折前/优惠默认隐藏（列面板随时开）
  {
    key: 'totalAmount',
    title: '应收金额',
    width: 110,
    align: 'right',
    format: (row) => money(row.totalAmount as string),
  },
  {
    key: 'grossAmount',
    title: '折前金额',
    width: 110,
    align: 'right',
    defaultHidden: true,
    format: (row) => sumText(row.totalAmount as string, row.discountAmount as string),
  },
  {
    key: 'discountAmount',
    title: '优惠金额',
    width: 110,
    align: 'right',
    defaultHidden: true,
    format: (row) => money(row.discountAmount as string),
  },
  { key: 'status', title: '状态', width: 90, align: 'center', slot: 'status' },
  { key: 'invoiceStatus', title: '开票', width: 84, align: 'center', slot: 'invoiceStatus' },
  // 打印状态（2026-10-07）：打印动作回写；编辑重出自动复位——默认隐藏，配「打印」筛选用；
  // 展示走 slot tag（format 留给导出复用）
  {
    key: 'printed',
    title: '打印',
    width: 84,
    align: 'center',
    defaultHidden: true,
    slot: 'printed',
    format: (row) => ((row as SalesOrderDto).printed ? '已打印' : '未打印'),
  },
  { key: 'creatorName', title: '业务员', width: 90, defaultHidden: true },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  // 行内操作列（固定右侧）：内联高频 + 「更多」下拉低频，见 use-sale-list-actions 注释
  {
    key: 'actions',
    title: '操作',
    width: 150,
    align: 'center',
    fixed: 'right',
    slot: 'actions',
  },
];
