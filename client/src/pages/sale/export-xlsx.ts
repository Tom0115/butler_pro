import { downloadXlsx } from '@/utils/export-xlsx';

// 销售/退货列表导出的命名层（落盘机械层已上提 utils/export-xlsx，2026-10-19 商品列表
// 也要导出时消除重复）：这里只保留「销售单」这个默认工作表名。

/** aoa（含表头首行）→ 单工作表 xlsx 下载（默认工作表名「销售单」；退货单传第三参） */
export function downloadSalesXlsx(
  aoa: (string | number)[][],
  filename: string,
  sheetName = '销售单',
): void {
  downloadXlsx(aoa, filename, sheetName);
}
