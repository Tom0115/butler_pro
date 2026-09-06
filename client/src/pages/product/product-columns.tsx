import { Button, Popconfirm, Tag } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { PRODUCT_STATUS, PRODUCT_STATUS_NAMES, type ProductDto } from '@butler/api-contracts';
import { money } from '../../utils/format';
import type { AgTableColumn } from '../../components/ag-table';

/** 列操作回调（由列表页注入：编辑/复制/删除） */
export interface ProductColumnHandlers {
  onEdit: (row: ProductDto) => void;
  onCopy: (row: ProductDto) => void;
  onDelete: (id: number) => void;
}

/**
 * 商品列表列定义（AgTable = AG Grid ColDef 透传）：成本列按 product.cost 权限显隐、
 * 操作列按 product.manage 显隐（A5）。排序/筛选按需单列开启（默认关闭，见 AgTable 默认配置）。
 */
export function buildProductColumns(
  canManage: boolean,
  canSeeCost: boolean,
  handlers: ProductColumnHandlers,
): AgTableColumn<ProductDto>[] {
  const costColumns: AgTableColumn<ProductDto>[] = canSeeCost
    ? [
        { field: 'avgCost', headerName: '移动均价', width: 100, valueFormatter: (p) => money(p.value) },
        { field: 'lastCostPrice', headerName: '最近进价', width: 100, valueFormatter: (p) => money(p.value) },
        { field: 'lastPurchaseDate', headerName: '最近入库', width: 110, valueFormatter: (p) => p.value ?? '—' },
        { field: 'defaultSupplierName', headerName: '默认供应商', width: 110, valueFormatter: (p) => p.value ?? '—' },
      ]
    : [];

  const actionColumns: AgTableColumn<ProductDto>[] = canManage
    ? [
        {
          colId: 'actions',
          headerName: '操作',
          width: 170,
          pinned: 'right',
          cellRenderer: (p: ICellRendererParams<ProductDto>) => {
            const row = p.data;
            if (!row) return null;
            return (
              <>
                <Button type="link" size="small" onClick={() => handlers.onEdit(row)}>
                  编辑
                </Button>
                <Button type="link" size="small" onClick={() => handlers.onCopy(row)}>
                  复制
                </Button>
                <Popconfirm
                  title="删除后不可恢复，确认删除该商品？"
                  onConfirm={() => handlers.onDelete(row.id)}
                >
                  <Button type="link" size="small" danger>
                    删除
                  </Button>
                </Popconfirm>
              </>
            );
          },
        },
      ]
    : [];

  return [
    { field: 'code', headerName: '编码', width: 90 },
    // 名称截断时悬浮展示全称（enableBrowserTooltips 原生 title）
    { field: 'name', headerName: '名称', width: 160, tooltipField: 'name' },
    { field: 'spec', headerName: '规格', width: 110, valueFormatter: (p) => p.value ?? '—' },
    { field: 'categoryName', headerName: '分类', width: 110 },
    { field: 'brandName', headerName: '品牌', width: 100, valueFormatter: (p) => p.value ?? '—' },
    { field: 'unitName', headerName: '单位', width: 70 },
    { field: 'salePrice', headerName: '销售价', width: 100, valueFormatter: (p) => money(p.value) },
    {
      field: 'minSalePrice',
      headerName: '最低售价',
      width: 100,
      valueFormatter: (p) => (p.value == null ? '不限制' : money(p.value)),
    },
    { field: 'qty', headerName: '库存', width: 90, valueFormatter: (p) => String(p.value ?? 0) },
    ...costColumns,
    {
      field: 'status',
      headerName: '状态',
      width: 80,
      cellRenderer: (p: ICellRendererParams<ProductDto, ProductDto['status']>) => (
        <Tag color={p.value === PRODUCT_STATUS.ENABLED ? 'green' : 'default'}>
          {p.value != null ? PRODUCT_STATUS_NAMES[p.value] : ''}
        </Tag>
      ),
    },
    ...actionColumns,
  ];
}
