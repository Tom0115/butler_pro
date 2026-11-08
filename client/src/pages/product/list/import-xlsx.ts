import { moneyText } from '@/utils/money';

// 商品 Excel 导入的纯函数层（3.1，M2 附带）：
// 模板生成与工作簿解析不碰 UI/网络，供 import-modal 视图调用；
// 解析出的行不定字段类型，交契约 zod 校验收口。
// xlsx（419kB）改动态 import（2026-10-20）：本模块被商品列表静态依赖，
// 顶层 import 会让「打开商品列表即拉 xlsx」；改为两处入口内按需拉 chunk。

// 模板列（顺序即模板列序；解析按列名映射，与契约 ProductImportRowSchema 对应）
const TEMPLATE_COLUMNS = [
  ['编码', '名称', '别名', '分类', '品牌', '规格', '单位', '进货价', '销售价', '期初库存', '库存下限', '库存上限'],
  ['', '农夫山泉红盖水', '农夫,红盖水', '饮料/水', '农夫山泉', '550ml×24/箱', '箱', 30, 45, 10, 5, 100],
  ['', '康师傅方便面', '酸菜面', '食品', '', '袋', '袋', 2.8, 4, 50, 10, 200],
] as unknown[][];

const FIELD_BY_COLUMN: Record<string, string> = {
  编码: 'code',
  名称: 'name',
  别名: 'aliases',
  分类: 'categoryPath',
  品牌: 'brandName',
  规格: 'spec',
  单位: 'unitName',
  进货价: 'purchasePrice',
  销售价: 'salePrice',
  期初库存: 'initialQty',
  库存下限: 'minStock',
  库存上限: 'maxStock',
};

// 解析出的单行（未定字段类型，交契约 zod 校验收口）
export type ParsedRow = Record<string, string | number | undefined> & { __row: number };

// 模板单元格 → canonical 金额/数量文本（backend.md string 模式）：空/非法为 undefined
// （非法形态不静默归 0，交后端逐行反馈"须为数字"）
function toMoneyText(v: string | number | undefined): string | undefined {
  const raw = typeof v === 'number' ? (Number.isFinite(v) ? v.toString() : '') : (v?.trim() ?? '');
  if (raw === '') return undefined;
  return /^-?\d+(\.\d{1,2})?$/.test(raw) ? moneyText(raw) : undefined;
}

export async function downloadTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.aoa_to_sheet(TEMPLATE_COLUMNS);
  ws['!cols'] = TEMPLATE_COLUMNS[0].map(() => ({ wch: 14 }));
  const guide = XLSX.utils.aoa_to_sheet([
    ['商品批量导入模板 · 填写说明'],
    ['1. 编码：留空则自动分配 P 开头的流水号（P1001、P1002…，删除商品不会回收号码）；手填不与已有重复即可（任意字符，但 P+数字是系统保留段）'],
    ['2. 名称：必填'],
    ['3. 别名：多个用逗号或顿号分隔（如"农夫,红盖水"），单个别名内不能含逗号'],
    ['4. 分类：可空（空 = 未分类）。填分类名，或多级用 / 分隔（如 饮料/水/矿泉水，最多 5 级）；须与分类管理中已建的名称一致'],
    ['5. 品牌：可空；不存在会自动新建'],
    ['6. 规格：可空（如 550ml×24/箱）'],
    ['7. 单位：必填。须与单位管理中已有单位一致（如 瓶/箱/袋）'],
    ['8. 进货价：可空。人工维护的参考价'],
    ['9. 销售价：必填'],
    ['10. 期初库存：可空。>0 时生成一笔"期初"库存流水'],
    ['11. 库存下限/上限：可空。设值后低于下限/高于上限触发库存预警'],
    ['12. 导入逐行独立处理：单行失败不影响其他行，完成后逐行反馈成功/失败原因'],
  ]);
  guide['!cols'] = [{ wch: 90 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '商品导入');
  XLSX.utils.book_append_sheet(wb, guide, '填写说明');
  XLSX.writeFile(wb, '商品导入模板.xlsx');
}

// 前端解析工作簿为行数组（第一行为表头，按列名映射；数字单元格直取，其余转字符串）
export async function parseWorkbook(file: File): Promise<ParsedRow[]> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
  if (grid.length < 2) return [];
  const headers = (grid[0] as Array<string | null>).map((h) => String(h ?? '').trim());
  const rows: ParsedRow[] = [];
  for (let i = 1; i < grid.length; i++) {
    const cells = grid[i] as Array<string | number | null>;
    // 整行全空跳过（Excel 尾部常见空行）
    if (!cells || cells.every((c) => c == null || String(c).trim() === '')) continue;
    const row: ParsedRow = { __row: i + 1 };
    headers.forEach((h, idx) => {
      const field = FIELD_BY_COLUMN[h];
      if (!field) return;
      const cell = cells[idx];
      if (cell == null || String(cell).trim() === '') return;
      row[field] = typeof cell === 'number' ? cell : String(cell).trim();
    });
    rows.push(row);
  }
  return rows;
}

// 解析行 → 契约上传体（金额/数量经 canonical 文本归一）
export function toImportRows(parsed: ParsedRow[]) {
  return parsed.map((r) => ({
    // Excel 表内真实行号：空行被跳过后下标会错位，结果表要能对回用户正在改的那一行
    row: r.__row,
    code: String(r.code ?? ''),
    name: String(r.name ?? ''),
    aliases: String(r.aliases ?? ''),
    categoryPath: String(r.categoryPath ?? ''),
    brandName: String(r.brandName ?? ''),
    spec: String(r.spec ?? ''),
    unitName: String(r.unitName ?? ''),
    purchasePrice: toMoneyText(r.purchasePrice),
    salePrice: toMoneyText(r.salePrice) ?? '',
    initialQty: toMoneyText(r.initialQty),
    minStock: toMoneyText(r.minStock),
    maxStock: toMoneyText(r.maxStock),
  }));
}
