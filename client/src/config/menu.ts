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
          // 销售开单收进两个列表项的 plus 快捷钮（2026-10-10 用户定稿：侧栏只留两张单据
          // 列表）；入口文案与页面名不同（销售单/销售退货单），显式 label 走例外通道
          { path: '/sale/list', label: '销售单', plus: { path: '/sale/pos' } },
          { path: '/sale/return-list', label: '销售退货单', plus: { path: '/sale/return-create' } },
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
        // 单模块平铺（2026-10-11 用户定稿）：四项按使用动线排序——现状（实时库存，
        // 看+改一体工作台）→ 操作（盘点）→ 监控（预警）→ 追溯（流水）；「查询」能力
        // 标签罩住工作台页是语义错位，四项小域平铺不再分组。库存调整无独立页：入口
        // 收编进实时库存列表行内快捷调整（点库存数量格），台账=流水按类型「调整」筛选
        actions: [
          { path: '/inventory/stock' },
          { path: '/inventory/stocktake', permission: 'inventory.stocktake' },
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
