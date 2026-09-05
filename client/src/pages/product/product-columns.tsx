import { Button, Popconfirm, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PRODUCT_STATUS, PRODUCT_STATUS_NAMES, type ProductDto } from '@butler/api-contracts';
import { money } from '../../utils/format';

/** 列操作回调（由列表页注入：编辑/复制/删除） */
export interface ProductColumnHandlers {
  onEdit: (row: ProductDto) => void;
  onCopy: (row: ProductDto) => void;
  onDelete: (id: number) => void;
}

/** 商品列表列定义：成本列按 product.cost 权限显隐、操作列按 product.manage 显隐（A5） */
export function buildProductColumns(
  canManage: boolean,
  canSeeCost: boolean,
  handlers: ProductColumnHandlers,
): ColumnsType<ProductDto> {
  const costColumns: ColumnsType<ProductDto> = canSeeCost
    ? [
        { title: '移动均价', dataIndex: 'avgCost', width: 100, render: money },
        { title: '最近进价', dataIndex: 'lastCostPrice', width: 100, render: money },
        { title: '最近入库', dataIndex: 'lastPurchaseDate', width: 110, render: (v) => v ?? '—' },
        {
          title: '默认供应商',
          dataIndex: 'defaultSupplierName',
          width: 110,
          render: (v) => v ?? '—',
        },
      ]
    : [];

  return [
    { title: '编码', dataIndex: 'code', width: 90 },
    { title: '名称', dataIndex: 'name', width: 160, ellipsis: true },
    { title: '规格', dataIndex: 'spec', width: 110, ellipsis: true, render: (v) => v ?? '—' },
    { title: '分类', dataIndex: 'categoryName', width: 110, ellipsis: true },
    { title: '品牌', dataIndex: 'brandName', width: 100, render: (v) => v ?? '—' },
    { title: '单位', dataIndex: 'unitName', width: 70 },
    { title: '销售价', dataIndex: 'salePrice', width: 100, render: money },
    {
      title: '最低售价',
      dataIndex: 'minSalePrice',
      width: 100,
      render: (v) => (v == null ? '不限制' : money(v)),
    },
    { title: '库存', dataIndex: 'qty', width: 90, render: (v) => v ?? 0 },
    ...costColumns,
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      render: (v: ProductDto['status']) => (
        <Tag color={v === PRODUCT_STATUS.ENABLED ? 'green' : 'default'}>
          {PRODUCT_STATUS_NAMES[v]}
        </Tag>
      ),
    },
    ...(canManage
      ? [
          {
            title: '操作',
            key: 'actions',
            width: 170,
            fixed: 'right' as const,
            render: (_: unknown, record: ProductDto) => (
              <>
                <Button type="link" size="small" onClick={() => handlers.onEdit(record)}>
                  编辑
                </Button>
                <Button type="link" size="small" onClick={() => handlers.onCopy(record)}>
                  复制
                </Button>
                <Popconfirm
                  title="删除后不可恢复，确认删除该商品？"
                  onConfirm={() => handlers.onDelete(record.id)}
                >
                  <Button type="link" size="small" danger>
                    删除
                  </Button>
                </Popconfirm>
              </>
            ),
          },
        ]
      : []),
  ];
}
