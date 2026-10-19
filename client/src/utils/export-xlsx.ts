import * as XLSX from 'xlsx';

// 列表导出的落盘层（2026-10-08 销售单列表首个接入；2026-10-10 退货单列表复用；
// 2026-10-19 迁至 utils 供商品列表复用）：行集 → 工作簿写盘的纯机械层；列选择与
// 单元格文本化归页面（它拥有列定义与 slot 列的取值函数）。aoa 首行 = 表头。

/** aoa（含表头首行）→ 单工作表 xlsx 下载；colsWidth 按内容长度自适应（中文双宽） */
export function downloadXlsx(
  aoa: (string | number)[][],
  filename: string,
  sheetName = 'Sheet1',
): void {
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  sheet['!cols'] = (aoa[0] ?? []).map((_, col) => {
    const width = Math.max(...aoa.map((row) => String(row[col] ?? '').length), 6);
    // 中文按双宽折算 + 2 余量，封顶 40 防单列吞屏
    const wide = Math.min(40, width * 1.6 + 2);
    return { wch: wide };
  });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  XLSX.writeFile(book, filename);
}
