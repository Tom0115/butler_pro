import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuthStore } from '@/store/auth';
import MainLayout from '@/components/layout/main-layout.vue';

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
      { path: '', component: () => import('@/pages/dashboard.vue') },
      { path: '/change-password', component: () => import('@/pages/change-password.vue') },

      // 基础资料（M2）
      { path: '/product/list', component: () => import('@/pages/product/list.vue') },
      // 菜单"新增商品"快捷入口：进列表页并自动打开新建抽屉
      { path: '/product/create', redirect: '/product/list?create=1' },
      { path: '/product/category', component: () => import('@/pages/product/category.vue') },
      { path: '/product/brand', component: () => import('@/pages/product/brand.vue') },
      { path: '/product/unit', component: () => import('@/pages/product/unit.vue') },

      // 采购（M3）
      { path: '/purchase/list', component: () => import('@/pages/purchase/list.vue') },
      { path: '/purchase/create', component: () => import('@/pages/purchase/form.vue') },
      { path: '/purchase/edit/:id', component: () => import('@/pages/purchase/form.vue') },
      { path: '/purchase/:id/confirm', component: () => import('@/pages/purchase/confirm.vue') },
      { path: '/purchase/return', component: () => import('@/pages/purchase/return.vue') },
      // 供应商（2026-09-08 从资料/菜单挪入采购；后端模块与权限码仍为 product.*，待迁移）
      { path: '/purchase/supplier', component: () => import('@/pages/product/supplier.vue') },
      // 菜单"新增供应商"快捷入口：进列表页并自动打开新建弹窗
      { path: '/purchase/supplier/create', redirect: '/purchase/supplier?create=1' },

      // 客户（2026-09-08 从资料/菜单独立为一级菜单；后端模块与权限码仍为 product.*，待迁移）
      { path: '/customer', component: () => import('@/pages/product/customer.vue') },
      // 菜单"新增客户"快捷入口：进列表页并自动打开新建弹窗
      { path: '/customer/create', redirect: '/customer?create=1' },

      // 销售（M4）
      { path: '/sale/pos', component: () => import('@/pages/sale/pos.vue') },
      { path: '/sale/list', component: () => import('@/pages/sale/list.vue') },
      { path: '/sale/edit/:id', component: () => import('@/pages/sale/edit.vue') },
      { path: '/sale/return', component: () => import('@/pages/sale/return.vue') },

      // 库存（M5）
      { path: '/inventory/stock', component: () => import('@/pages/inventory/stock.vue') },
      { path: '/inventory/records', component: () => import('@/pages/inventory/records.vue') },
      { path: '/inventory/stocktake', component: () => import('@/pages/inventory/stocktake.vue') },
      { path: '/inventory/warning', component: () => import('@/pages/inventory/warning.vue') },
      { path: '/inventory/adjust', component: () => import('@/pages/inventory/adjust.vue') },

      // 资金（M5）
      { path: '/fund/receivable', component: () => import('@/pages/fund/receivable.vue') },
      { path: '/fund/payable', component: () => import('@/pages/fund/payable.vue') },
      { path: '/fund/records', component: () => import('@/pages/fund/records.vue') },

      // 报表（M6）
      {
        path: '/report/inventory-summary',
        component: () => import('@/pages/report/inventory-summary.vue'),
      },
      { path: '/report/sales', component: () => import('@/pages/report/sales.vue') },
      { path: '/report/purchase', component: () => import('@/pages/report/purchase.vue') },

      // 系统（M1 收尾：真实页面）
      { path: '/system/user', component: () => import('@/pages/system/user.vue') },
      { path: '/system/log', component: () => import('@/pages/system/log.vue') },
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
