import type { ProColumn } from '@/components/ui/pro-table';
import { downloadXlsx } from '@/utils/export-xlsx';

/**
 * 列表导出 Excel 的共用壳（2026-10-23 收口）。
 *
 * 收口前 `exporting` / `tableRef` / 「列跟表格可见列」/ AOA 拼装这套脚手架在五个列表页
 * 各写一遍（销售/退货/收款/商品/对账），且已经漂移。这里只抽真正同构的部分：
 * ① 导出中态与重复点击防护；② 可见列取用（操作列一律排除）；
 * ③ 表头 + 数据行的 AOA 组装并调用 downloadXlsx。
 *
 * **刻意不抽**的差异化部分，留在各页：
 * - 取数（接口不同、对账单走 .rows 且要期初/期末）；
 * - 单元格文本规则（金额列是否出数值、slot 列中文名）；
 * - 文件名与 sheet 名、两条提示文案（逐字属产品契约，见 docs/REQUIREMENTS.md）。
 */
export function useListExport() {
  const exporting = ref(false);
  // 结构类型而非 InstanceType<typeof ProTable>——SFC 泛型组件不满足构造器约束
  const tableRef = ref<{ getVisibleColumns: () => ProColumn[] } | null>(null);

  /** 表格当前可见列（用户显隐调整即时生效；操作列不导出） */
  function visibleColumns(): ProColumn[] {
    return (tableRef.value?.getVisibleColumns() ?? []).filter((c) => c.key !== 'actions');
  }

  /** 包一层导出中态；导出进行中重复点击直接忽略 */
  async function runExport(task: () => Promise<void>): Promise<void> {
    if (exporting.value) return;
    exporting.value = true;
    try {
      await task();
    } finally {
      exporting.value = false;
    }
  }

  return { exporting, tableRef, visibleColumns, runExport };
}

export interface ExportRowsArgs<T> {
  columns: ProColumn[];
  rows: T[];
  cellText: (row: T, col: ProColumn) => string | number;
  filename: string;
  sheetName: string;
}

/** 表头取列 title、数据行按 cellText 取值，交给 downloadXlsx（懒加载 xlsx） */
export async function exportRowsToXlsx<T>(args: ExportRowsArgs<T>): Promise<void> {
  const { columns, rows, cellText, filename, sheetName } = args;
  const aoa: (string | number)[][] = [columns.map((c) => c.title)];
  for (const row of rows) aoa.push(columns.map((c) => cellText(row, c)));
  await downloadXlsx(aoa, filename, sheetName);
}
