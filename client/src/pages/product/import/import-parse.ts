import { moneyText } from '@/utils/money';
import { PRODUCT_IMPORT_TEMPLATE_VERSION } from './import-types';

const TEMPLATE_COLUMNS: unknown[][] = [
  [
    '商品名称*',
    '编码',
    '别名',
    '分类',
    '品牌',
    '规格',
    '单位*',
    '销售价*',
    '进货价',
    '期初库存',
    '库存下限',
    '库存上限',
    '备注',
  ],
  [
    '农夫山泉红盖水',
    '',
    '农夫,红盖水',
    '饮料/水',
    '农夫山泉',
    '550ml×24/箱',
    '箱',
    45,
    30,
    10,
    5,
    100,
    '整箱批发',
  ],
  ['康师傅红烧牛肉面', '', '', '食品', '', '袋', '袋', 4, 2.8, 50, 10, 200, ''],
];

const FIELD_BY_COLUMN: Record<string, string> = {
  商品名称: 'name',
  名称: 'name',
  编码: 'code',
  别名: 'aliases',
  分类: 'categoryPath',
  品牌: 'brandName',
  规格: 'spec',
  单位: 'unitName',
  单位名称: 'unitName',
  销售价: 'salePrice',
  进货价: 'purchasePrice',
  期初库存: 'initialQty',
  库存下限: 'minStock',
  库存上限: 'maxStock',
  备注: 'remark',
};

export type ParsedRow = Record<string, string | number | undefined> & { __row: number };

export function toMoneyText(v: string | number | undefined): string | undefined {
  const raw = typeof v === 'number' ? (Number.isFinite(v) ? v.toString() : '') : (v?.trim() ?? '');
  if (raw === '') return undefined;
  return /^-?\d+(\.\d{1,2})?$/.test(raw) ? moneyText(raw) : undefined;
}

function normalizeHeader(header: string): string {
  return header.replace(/\*/g, '').replace(/\s+/g, '').trim();
}

export async function downloadTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.aoa_to_sheet(TEMPLATE_COLUMNS);
  ws['!cols'] = TEMPLATE_COLUMNS[0].map((_, i) => ({ wch: i === 0 || i === 12 ? 20 : 14 }));
  const guide = XLSX.utils.aoa_to_sheet([
    [`商品批量导入模板 ${PRODUCT_IMPORT_TEMPLATE_VERSION} · 填写说明`],
    ['1. 带 * 的列为必填：商品名称、单位、销售价。'],
    ['2. 编码：留空则自动分配 P 开头的流水号（P1001、P1002…，删除商品不回收号码）；手填需全局唯一；P+纯数字为系统保留段，不可手填'],
    ['3. 别名：多个用逗号或顿号分隔（如“农夫,红盖水”），单个别名内不能含逗号'],
    ['4. 分类：可空（空 = 未分类）。多级用 / 分隔（如 饮料/水，最多 5 级），须与「分类管理」中已建的名称完全一致'],
    ['5. 品牌：可空。填了品牌就必须先在「品牌管理」中建好，导入不会自动新建品牌'],
    ['6. 单位：必填。须与「单位管理」中已有单位一致，导入不会自动新建单位'],
    ['7. 销售价：必填，数字，最多两位小数；进货价可空。'],
    ['8. 期初库存：可空，>0 时生成一笔“期初”库存流水。'],
    ['9. 库存下限/上限：可空，设值后低于下限/高于上限触发库存预警。'],
    ['10. 单文件最多 2000 行；超过请拆分为多个文件。'],
    ['11. 导入前会先做“预检”，逐行提示缺哪些品牌/单位/分类与错误原因；预检通过后再提交'],
  ]);
  guide['!cols'] = [{ wch: 96 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '商品导入');
  XLSX.utils.book_append_sheet(wb, guide, '填写说明');
  XLSX.writeFile(wb, `商品导入模板_${PRODUCT_IMPORT_TEMPLATE_VERSION}.xlsx`);
}

export async function parseWorkbook(file: File): Promise<ParsedRow[]> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
  if (grid.length < 2) return [];
  const headers = (grid[0] as Array<string | null>).map((h) => normalizeHeader(String(h ?? '')));
  const rows: ParsedRow[] = [];
  for (let i = 1; i < grid.length; i += 1) {
    const cells = grid[i] as Array<string | number | null>;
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

export function toImportRows(parsed: ParsedRow[]) {
  return parsed.map((r) => ({
    row: r.__row,
    code: String(r.code ?? ''),
    name: String(r.name ?? ''),
    aliases: String(r.aliases ?? ''),
    categoryPath: String(r.categoryPath ?? ''),
    brandName: String(r.brandName ?? ''),
    spec: String(r.spec ?? ''),
    unitName: String(r.unitName ?? ''),
    salePrice: toMoneyText(r.salePrice) ?? '',
    purchasePrice: toMoneyText(r.purchasePrice),
    initialQty: toMoneyText(r.initialQty),
    minStock: toMoneyText(r.minStock),
    maxStock: toMoneyText(r.maxStock),
    remark: String(r.remark ?? ''),
  }));
}
