import type { MenuDef } from './menu-types';

/** 侧边栏 + 悬浮卡片导航配置（页面清单见需求文档第 4 节，权限码见 5.7 矩阵）。
 *  页面文案不在此维护（2026-10-09 定稿）：action/plus 的 label 缺省按 path 派生路由
 *  meta.title（AppLayout 解析），菜单与页签/浏览器标签同源永不漂移；此处只管导航
 *  结构——分组、排序、图标、权限、直达形态 */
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
        actions: [{ path: '/' }],
      },
    ],
  },
  {
    key: '/customer',
    label: '客户',
    icon: 'users',
    permission: 'partner.view',
    modules: [
      {
        title: '客户',
        actions: [
          {
            path: '/customer',
            plus: { path: '/customer/create', permission: 'partner.manage' },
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
            path: '/product/list',
            plus: { path: '/product/create', permission: 'product.manage' },
          },
        ],
      },
      {
        title: '归类',
        actions: [
          // 商品分类维护已并入商品列表页左栏（category-panel），独立页面移除
          { path: '/product/brand' },
          { path: '/product/unit' },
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
          { path: '/sale/pos' },
          { path: '/sale/list' },
          { path: '/sale/return-list' },
        ],
      },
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
          { path: '/inventory/stocktake', permission: 'inventory.stocktake' },
          { path: '/inventory/adjust', permission: 'inventory.adjust' },
        ],
      },
      {
        title: '查询',
        actions: [
          { path: '/inventory/stock' },
          { path: '/inventory/warning' },
          { path: '/inventory/records' },
        ],
      },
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
          { path: '/report/inventory-summary' },
          { path: '/report/sales' },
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
      { title: '账号', actions: [{ path: '/system/user' }] },
      { title: '审计', actions: [{ path: '/system/log' }] },
    ],
  },
];

// 图标语义名取值范围见 components/ui/ui-icon/icons.ts（IconName 联合类型由 menu-types 校验）
