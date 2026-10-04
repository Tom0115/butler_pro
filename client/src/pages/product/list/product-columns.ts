import type { ProductDto } from '@butler/api-contracts';
import { money } from '@/utils/format';
import type { ProColumn } from '@/components/ui/pro-table';
import { tagDisabled } from '@/styles/tokens';

// 列操作回调（由列表页注入）：查看 = 详情抽屉；删除的确认弹窗在 List.vue 内处理。
// 价格列的行内改价不经此回调声明——slot 列由 List.vue 直接渲染 PriceEditCell（就近接线）
export interface ProductColumnHandlers {
  onView: (row: ProductDto) => void;
  onEdit: (row: ProductDto) => void;
  onCopy: (row: ProductDto) => void;
  onToggleStatus: (row: ProductDto) => void;
  onDelete: (row: ProductDto) => void;
}

// 停用 Tag 专属灰（列表状态列与详情抽屉标题共用）：弱化表达"不可用"，口径单源在 styles/tokens.ts
export const DISABLED_TAG_COLOR = tagDisabled;

// 价格列：有 manage 权限 = slot 列（List.vue 渲染 PriceEditCell，双击行内改价，Excel 惯例）；
// 无权限 = 纯展示 format（进货价未设置的空值走表格 — 通道）
function priceColumn(field: 'salePrice' | 'purchasePrice', canManage: boolean): ProColumn {
  const isSale = field === 'salePrice';
  const base: ProColumn = { key: field, title: isSale ? '销售价' : '进货价', width: 110, align: 'right' };
  if (canManage) return { ...base, slot: field };
  return {
    ...base,
    width: 100,
    format: (row) => (row[field] != null ? money(String(row[field])) : ''),
  };
}

// 商品列表列定义（ProTable display 形态）：成本列按 product.cost 权限显隐、操作列按
// product.manage 显隐（A5）并固定在右侧。规格定宽（2026-10-03 用户定稿：拖列宽时其他列
// 纹丝不动——AG Grid 默认模式，全定宽 + 填充列承接余量；不再用弹性列吃余量）
export function buildProductColumns(
  canManage: boolean,
  canSeeCost: boolean,
  _handlers: ProductColumnHandlers,
): ProColumn[] {
  // 成本列只留人工维护的进货价（采购流程不保证每单都走系统，自动维护的均价/最近进价在详情抽屉查看）
  const costColumns: ProColumn[] = canSeeCost ? [priceColumn('purchasePrice', canManage)] : [];
  // 操作列（固定右侧）。经显式类型变量承载条件数组——三元展开里的字面量不受上下文类型约束会拓宽
  const actionColumns: ProColumn[] = canManage
    ? [{ key: 'actions', title: '操作', width: 150, align: 'center', fixed: 'right', slot: 'actions' }]
    : [];
  return [
    { key: 'code', title: '编码', width: 90 },
    // 名称/规格超长省略，悬停 title 全文（表格展示通道自带）
    { key: 'name', title: '名称', width: 160 },
    { key: 'spec', title: '规格', width: 200, minWidth: 110 },
    { key: 'categoryName', title: '分类', width: 110 },
    { key: 'brandName', title: '品牌', width: 100 },
    { key: 'unitName', title: '单位', width: 70, align: 'center' },
    priceColumn('salePrice', canManage),
    ...costColumns,
    { key: 'qty', title: '库存', width: 90, align: 'right', format: (row) => String(row.qty ?? 0) },
    { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
    ...actionColumns,
  ];
}
