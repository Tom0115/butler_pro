import { NButton, NDropdown, NTag } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import { PRODUCT_STATUS, PRODUCT_STATUS_NAMES, type ProductDto } from '@butler/api-contracts';
import { money } from '@/utils/format';
import {
  cellRendererFn,
  inlineEditCell,
  type DataTableColumn,
} from '@/components/ui/data-table';

// 列操作回调（由列表页注入）：查看 = 详情抽屉；删除的确认弹窗在 list.vue 内处理
export interface ProductColumnHandlers {
  onView: (row: ProductDto) => void;
  onEdit: (row: ProductDto) => void;
  onCopy: (row: ProductDto) => void;
  onToggleStatus: (row: ProductDto) => void;
  onDelete: (row: ProductDto) => void;
  /** 行内快速改价（零售店主路径）：field 为目标价格字段，值已变化且非空 */
  onUpdatePrice: (row: ProductDto, field: 'salePrice' | 'purchasePrice', value: string) => Promise<void>;
}

/** 行内快速改价格（双击格进入编辑，Excel 惯例防误触）：无 manage 权限时退回纯展示 */
function priceCell(
  handlers: ProductColumnHandlers,
  field: 'salePrice' | 'purchasePrice',
): DataTableColumn<ProductDto> {
  const isSale = field === 'salePrice';
  return {
    field,
    headerName: isSale ? '销售价' : '进货价',
    width: 110,
    cellRenderer: inlineEditCell<ProductDto>({
      display: (row) => money(row[field]),
      // 进货价未设置 = 空串起步首填；空值提交在格内已拦（不会发请求）
      initial: (row) => row[field] ?? '',
      min: '0.01',
      emptyText: isSale ? '—' : '未设置',
      submit: (row, v) => handlers.onUpdatePrice(row, field, v),
    }),
  };
}

// 停用 Tag 专属灰（列表状态列与详情抽屉标题共用）：弱化表达"不可用"，文字深于占位灰以免像空值
export const DISABLED_TAG_COLOR = { color: '#f4f4f5', textColor: '#71717a' };

/**
 * 商品列表列定义（DataTable = AG Grid ColDef 透传）：成本列按 product.cost 权限显隐、
 * 操作列按 product.manage 显隐（A5）。排序/筛选按需单列开启（默认关闭，见 DataTable 默认配置）。
 */
export function buildProductColumns(
  canManage: boolean,
  canSeeCost: boolean,
  handlers: ProductColumnHandlers,
): DataTableColumn<ProductDto>[] {
  // 成本列只留人工维护的进货价（采购流程不保证每单都走系统，自动维护的
  // 均价/最近进价/最近入库/默认供应商在详情抽屉查看）；有 manage 权限时即铅笔行内改价
  const costColumns: DataTableColumn<ProductDto>[] = canSeeCost
    ? [canManage ? priceCell(handlers, 'purchasePrice') : { field: 'purchasePrice', headerName: '进货价', width: 100, valueFormatter: (p) => money(p.value) }]
    : [];

  // 操作列：查看/修改 高频内联，低频动作（复制/启停/删除）收进"更多"下拉
  const actionColumns: DataTableColumn<ProductDto>[] = canManage
    ? [
        {
          colId: 'actions',
          headerName: '操作',
          width: 150,
          pinned: 'right',
          cellRenderer: cellRendererFn<ProductDto, unknown>((p) => {
            const row = p.data;
            if (!row) return null;
            const moreOptions: DropdownOption[] = [
              { label: '复制', key: 'copy' },
              { label: row.status === PRODUCT_STATUS.ENABLED ? '停用' : '启用', key: 'toggle-status' },
              { label: '删除', key: 'delete' },
            ];
            return h('span', { style: { display: 'inline-flex', gap: '12px' } }, [
              h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => handlers.onView(row) }, () => '查看'),
              h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => handlers.onEdit(row) }, () => '修改'),
              h(
                NDropdown,
                {
                  trigger: 'click',
                  options: moreOptions,
                  onSelect: (key: string | number) => {
                    if (key === 'copy') handlers.onCopy(row);
                    else if (key === 'toggle-status') handlers.onToggleStatus(row);
                    else if (key === 'delete') handlers.onDelete(row);
                  },
                },
                () => h(NButton, { text: true, type: 'primary', size: 'small' }, () => '更多'),
              ),
            ]);
          }),
        },
      ]
    : [];

  return [
    { field: 'code', headerName: '编码', width: 90 },
    // 名称截断时悬浮展示全称（enableBrowserTooltips 原生 title）
    { field: 'name', headerName: '名称', width: 160, tooltipField: 'name' },
    {
      field: 'spec',
      headerName: '规格',
      flex: 1,
      minWidth: 110,
      tooltipField: 'spec',
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'categoryName', headerName: '分类', width: 110 },
    {
      field: 'brandName',
      headerName: '品牌',
      width: 100,
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'unitName', headerName: '单位', width: 70 },
    canManage ? priceCell(handlers, 'salePrice') : { field: 'salePrice', headerName: '销售价', width: 100, valueFormatter: (p) => money(p.value) },
    ...costColumns,
    {
      field: 'qty',
      headerName: '库存',
      width: 90,
      valueFormatter: (p) => String(p.value ?? 0),
    },
    {
      field: 'status',
      headerName: '状态',
      width: 80,
      cellRenderer: cellRendererFn<ProductDto, ProductDto['status']>((p) =>
        h(
          NTag,
          p.value === PRODUCT_STATUS.ENABLED
            ? { type: 'success', size: 'small', bordered: false }
            : { size: 'small', bordered: false, color: DISABLED_TAG_COLOR },
          () => (p.value != null ? PRODUCT_STATUS_NAMES[p.value] : ''),
        ),
      ),
    },
    ...actionColumns,
  ];
}
