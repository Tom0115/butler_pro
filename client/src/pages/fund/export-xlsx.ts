import * as XLSX from 'xlsx';

// 收款单列表导出的落盘层（2026-10-15，照销售单 export-xlsx 同款机械层）：
// 行集 → 工作簿写盘；列选择与单元格文本化归页面。aoa 首行 = 表头。

/** aoa（含表头首行）→ 单工作表 xlsx 下载；colsWidth 按内容长度自适应（中文双宽） */
export function downloadFundXlsx(
  aoa: (string | number)[][],
  filename: string,
  sheetName = '收款单',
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
