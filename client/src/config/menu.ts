import type { MenuDef } from './menu-types';

/** 侧边栏 + 悬浮卡片导航配置（页面清单见需求文档第 4 节，权限码见 5.7 矩阵） */
export const MENU: MenuDef[] = [
  {
    key: '/',
    label: '首页',
    icon: 'home',
    permission: 'dashboard',
    direct: true,
    modules: [
      {
        title: '概览',
        actions: [{ label: '仪表盘', path: '/' }],
      },
    ],
  },
  {
    key: '/customer',
    label: '客户',
    icon: 'users',
    permission: 'product.view',
    modules: [
      {
        title: '客户',
        actions: [
          {
            label: '客户管理',
            path: '/customer',
            plus: {
              label: '新增客户',
              path: '/customer/create',
              permission: 'product.manage',
            },
          },
        ],
      },
    ],
  },
  {
    key: '/product',
    label: '商品',
    icon: 'database',
    permission: 'product.view',
    modules: [
      {
        title: '商品',
        actions: [
          {
            label: '商品',
            path: '/product/list',
            plus: { label: '新增商品', path: '/product/create', permission: 'product.manage' },
          },
        ],
      },
      {
        title: '归类',
        actions: [
          { label: '商品分类', path: '/product/category' },
          { label: '品牌管理', path: '/product/brand' },
          { label: '单位管理', path: '/product/unit' },
        ],
      },
    ],
  },
  {
    key: '/purchase',
    label: '采购',
    icon: 'shopping-cart',
    permission: 'purchase.view',
    modules: [
      {
        title: '采购',
        actions: [
          {
            label: '供应商管理',
            path: '/purchase/supplier',
            plus: {
              label: '新增供应商',
              path: '/purchase/supplier/create',
              permission: 'product.manage',
            },
          },
          {
            label: '采购单列表',
            path: '/purchase/list',
            plus: {
              label: '新增采购单',
              path: '/purchase/create',
              permission: 'purchase.manage',
            },
          },
        ],
      },
      {
        title: '售后',
        actions: [
          { label: '采购退货', path: '/purchase/return', permission: 'purchase.manage' },
        ],
      },
    ],
  },
  {
    key: '/sale',
    label: '销售',
    icon: 'store',
    permission: 'sale.pos',
    modules: [
      {
        title: '销售',
        actions: [
          { label: '销售开单', path: '/sale/pos' },
          { label: '销售单列表', path: '/sale/list' },
        ],
      },
      { title: '售后', actions: [{ label: '销售退换货', path: '/sale/return' }] },
    ],
  },
  {
    key: '/inventory',
    label: '库存',
    icon: 'inbox',
    permission: 'inventory.view',
    modules: [
      {
        title: '库存',
        actions: [
          { label: '实时库存', path: '/inventory/stock' },
          { label: '出入库流水', path: '/inventory/records' },
        ],
      },
      {
        title: '盘点',
        actions: [
          {
            label: '库存盘点',
            path: '/inventory/stocktake',
            permission: 'inventory.stocktake',
          },
        ],
      },
      {
        title: '预警与调整',
        actions: [
          { label: '库存预警', path: '/inventory/warning' },
          { label: '报损报溢', path: '/inventory/adjust', permission: 'inventory.adjust' },
        ],
      },
    ],
  },
  {
    key: '/fund',
    label: '资金',
    icon: 'dollar',
    permission: 'fund.view',
    modules: [
      {
        title: '往来',
        actions: [
          { label: '应收账款', path: '/fund/receivable' },
          { label: '应付账款', path: '/fund/payable' },
        ],
      },
      { title: '收付', actions: [{ label: '收付款记录', path: '/fund/records' }] },
    ],
  },
  {
    key: '/report',
    label: '报表',
    icon: 'chart-column',
    permission: 'report.view',
    modules: [
      {
        title: '经营',
        actions: [
          { label: '进销存汇总', path: '/report/inventory-summary' },
          { label: '销售报表', path: '/report/sales' },
          { label: '采购报表', path: '/report/purchase' },
        ],
      },
    ],
  },
  {
    key: '/system',
    label: '系统',
    icon: 'settings',
    permission: 'system.user',
    modules: [
      { title: '账号', actions: [{ label: '用户管理', path: '/system/user' }] },
      { title: '审计', actions: [{ label: '操作日志', path: '/system/log' }] },
    ],
  },
];

// 图标语义名取值范围见 components/app-icon/icons.ts（IconName 联合类型由 menu-types 校验）
