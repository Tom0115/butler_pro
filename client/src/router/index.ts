import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuthStore } from '@/store/auth';
import MainLayout from '@/components/layout/main-layout.vue';

declare module 'vue-router' {
  interface RouteMeta {
    /** 页签标题（tab-bar 展示） */
    title?: string;
    /** 同一组件挂多条路由（新增/编辑）时指明组件名作缓存钥匙；缺省 = 路由 name */
    cacheName?: string;
    /** 不入页签、不入 KeepAlive 缓存（/redirect 中转页） */
    hideTab?: boolean;
  }
}

// 主布局内的路由：name 全局唯一（vue-router 同名会顶掉先注册的），默认 name = 页面组件
// defineOptions({ name })；共用组件的路由用 meta.cacheName 指向组件名——它是 tab-bar /
// KeepAlive include 的缓存钥匙（缺一不缓存，见 store/tabbar.ts）。
const routes: RouteRecordRaw[] = [
  { path: '/login', component: () => import('@/pages/login.vue') },

  // 送货单打印：独立布局（无侧边栏，241×140 纸张）
  { path: '/sale/print/:id', component: () => import('@/pages/sale/print.vue') },
  { path: '/sale/return/print/:id', component: () => import('@/pages/sale/print-return.vue') },
  // 采购单打印/导出长图（A4）
  { path: '/purchase/print/:id', component: () => import('@/pages/purchase/print.vue') },
  // 盘点表打印（A4，M5 遗留补齐）
  { path: '/inventory/stocktake/print/:id', component: () => import('@/pages/inventory/stocktake-print.vue') },

  {
    path: '/',
    component: MainLayout,
    children: [
      { path: '', name: 'Dashboard', meta: { title: '首页' }, component: () => import('@/pages/dashboard.vue') },
      {
        path: '/change-password',
        name: 'ChangePassword',
        meta: { title: '修改密码' },
        component: () => import('@/pages/change-password.vue'),
      },
      // 页签"刷新当前页"中转（留在布局内，刷新时侧栏/页签栏不重挂）
      {
        path: '/redirect/:path(.*)',
        name: 'RedirectView',
        meta: { hideTab: true },
        component: () => import('@/components/layout/redirect-view.vue'),
      },

      // 基础资料（M2）
      { path: '/product/list', name: 'ProductList', meta: { title: '商品列表' }, component: () => import('@/pages/product/list.vue') },
      // 商品新建/编辑/复制为独立页面（2026-09-09 由抽屉改为整页；复制经 ?copy=<id>）
      { path: '/product/create', name: 'ProductCreate', meta: { title: '新增商品', cacheName: 'ProductForm' }, component: () => import('@/pages/product/form.vue') },
      { path: '/product/edit/:id', name: 'ProductEdit', meta: { title: '编辑商品', cacheName: 'ProductForm' }, component: () => import('@/pages/product/form.vue') },
      // 商品分类维护并入商品列表页左栏 category-panel（2026-09-09，独立分类页已移除）
      { path: '/product/brand', name: 'ProductBrand', meta: { title: '品牌管理' }, component: () => import('@/pages/product/brand.vue') },
      { path: '/product/unit', name: 'ProductUnit', meta: { title: '单位管理' }, component: () => import('@/pages/product/unit.vue') },

      // 采购（M3）
      { path: '/purchase/list', name: 'PurchaseList', meta: { title: '采购单' }, component: () => import('@/pages/purchase/list.vue') },
      { path: '/purchase/create', name: 'PurchaseCreate', meta: { title: '采购开单', cacheName: 'PurchaseForm' }, component: () => import('@/pages/purchase/form.vue') },
      { path: '/purchase/edit/:id', name: 'PurchaseEdit', meta: { title: '编辑采购单', cacheName: 'PurchaseForm' }, component: () => import('@/pages/purchase/form.vue') },
      { path: '/purchase/:id/confirm', name: 'PurchaseConfirm', meta: { title: '采购到货确认' }, component: () => import('@/pages/purchase/confirm.vue') },
      { path: '/purchase/return', name: 'PurchaseReturn', meta: { title: '采购退货' }, component: () => import('@/pages/purchase/return.vue') },
      // 供应商（2026-09-08 从资料/菜单挪入采购；页面文件 2026-09-10 移至 pages/partner；后端模块与权限码仍为 product.*，待迁移）
      { path: '/purchase/supplier', name: 'SupplierList', meta: { title: '供应商' }, component: () => import('@/pages/partner/supplier.vue') },
      // 菜单"新增供应商"快捷入口：进列表页并自动打开新建弹窗
      { path: '/purchase/supplier/create', redirect: '/purchase/supplier?create=1' },

      // 客户（2026-09-08 从资料/菜单独立为一级菜单；页面文件 2026-09-10 移至 pages/partner；后端模块与权限码仍为 product.*，待迁移）
      { path: '/customer', name: 'CustomerList', meta: { title: '客户' }, component: () => import('@/pages/partner/customer.vue') },
      // 菜单"新增客户"快捷入口：进列表页并自动打开新建弹窗
      { path: '/customer/create', redirect: '/customer?create=1' },

      // 销售（M4）
      { path: '/sale/pos', name: 'SalePos', meta: { title: '销售开单' }, component: () => import('@/pages/sale/pos.vue') },
      { path: '/sale/list', name: 'SaleList', meta: { title: '销售单' }, component: () => import('@/pages/sale/list.vue') },
      { path: '/sale/edit/:id', name: 'SaleEdit', meta: { title: '编辑销售单' }, component: () => import('@/pages/sale/edit.vue') },
      { path: '/sale/return', name: 'SaleReturn', meta: { title: '销售退货' }, component: () => import('@/pages/sale/return.vue') },

      // 库存（M5）
      { path: '/inventory/stock', name: 'InventoryStock', meta: { title: '实时库存' }, component: () => import('@/pages/inventory/stock.vue') },
      { path: '/inventory/records', name: 'InventoryRecords', meta: { title: '出入库流水' }, component: () => import('@/pages/inventory/records.vue') },
      { path: '/inventory/stocktake', name: 'InventoryStocktake', meta: { title: '库存盘点' }, component: () => import('@/pages/inventory/stocktake.vue') },
      { path: '/inventory/warning', name: 'InventoryWarning', meta: { title: '库存预警' }, component: () => import('@/pages/inventory/warning.vue') },
      { path: '/inventory/adjust', name: 'InventoryAdjust', meta: { title: '库存调整' }, component: () => import('@/pages/inventory/adjust.vue') },

      // 资金（M5）
      { path: '/fund/receivable', name: 'FundReceivable', meta: { title: '应收' }, component: () => import('@/pages/fund/receivable.vue') },
      { path: '/fund/payable', name: 'FundPayable', meta: { title: '应付' }, component: () => import('@/pages/fund/payable.vue') },
      { path: '/fund/records', name: 'FundRecords', meta: { title: '收付款记录' }, component: () => import('@/pages/fund/records.vue') },

      // 报表（M6）
      {
        path: '/report/inventory-summary',
        name: 'ReportInventorySummary',
        meta: { title: '库存汇总' },
        component: () => import('@/pages/report/inventory-summary.vue'),
      },
      { path: '/report/sales', name: 'ReportSales', meta: { title: '销售报表' }, component: () => import('@/pages/report/sales.vue') },
      { path: '/report/purchase', name: 'ReportPurchase', meta: { title: '采购报表' }, component: () => import('@/pages/report/purchase.vue') },

      // 系统（M1 收尾：真实页面）
      { path: '/system/user', name: 'SystemUser', meta: { title: '用户管理' }, component: () => import('@/pages/system/user.vue') },
      { path: '/system/log', name: 'SystemLog', meta: { title: '操作日志' }, component: () => import('@/pages/system/log.vue') },
    ],
  },

  // 模块根路径统一跳首个子页
  { path: '/product', redirect: '/product/list' },
  { path: '/purchase', redirect: '/purchase/list' },
  { path: '/sale', redirect: '/sale/pos' },
  { path: '/inventory', redirect: '/inventory/stock' },
  { path: '/fund', redirect: '/fund/receivable' },
  { path: '/report', redirect: '/report/inventory-summary' },
  { path: '/system', redirect: '/system/user' },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

// 路由守卫：未登录一律跳 /login（9.4）
router.beforeEach((to) => {
  const auth = useAuthStore();
  if (to.path !== '/login' && !auth.token) {
    return { path: '/login', replace: true };
  }
});

export default router;
