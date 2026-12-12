// 列表导出的落盘层（2026-10-08 销售单列表首个接入；2026-10-10 退货单列表复用；
// 2026-10-19 迁至 utils 供商品列表复用）：行集 → 工作簿写盘的纯机械层；列选择与
// 单元格文本化归页面（它拥有列定义与 slot 列的取值函数）。aoa 首行 = 表头。

type Aoa = (string | number)[][];

/**
 * aoa（含表头首行）→ 单工作表 xlsx 下载；colsWidth 按内容长度自适应（中文双宽）。
 * xlsx 是 419kB 的惰性依赖（2026-10-20 改动态 import）：只在点导出时才拉 chunk，
 * 列表页首屏不再为它买单——故本函数 async，调用方需 await。
 */
export async function downloadXlsx(aoa: Aoa, filename: string, sheetName = 'Sheet1'): Promise<void> {
  const XLSX = await import('xlsx');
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
