import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuthStore } from '@/store/auth';
import MainLayout from '@/components/layout/AppLayout.vue';

declare module 'vue-router' {
  interface RouteMeta {
    /** 页签标题（tab-bar 展示） */
    title?: string;
    /** 同一组件挂多条路由（新增/编辑）时指明组件名作缓存钥匙；缺省 = 路由 name */
    cacheName?: string;
    /** 不入页签、不入 KeepAlive 缓存（如 /dev 演示页） */
    hideTab?: boolean;
    /** PartnerForm 专用：客户/供应商表单形态 */
    kind?: 'customer' | 'supplier';
  }
}

// 主布局内的路由：name 全局唯一（vue-router 同名会顶掉先注册的），默认 name = 页面组件
// defineOptions({ name })；共用组件的路由用 meta.cacheName 指向组件名——它是 tab-bar /
// KeepAlive include 的缓存钥匙（缺一不缓存，见 store/tabbar.ts）。
const routes: RouteRecordRaw[] = [
  { path: '/login', component: () => import('@/pages/Login.vue') },

  // 送货单打印：独立布局（无侧边栏，241×140 纸张）
  { path: '/sale/print/:id', component: () => import('@/pages/sale/Print.vue') },
  { path: '/sale/return/print/:id', component: () => import('@/pages/sale/PrintReturn.vue') },
  // 采购单打印/导出长图（A4）
  { path: '/purchase/print/:id', component: () => import('@/pages/purchase/Print.vue') },
  // 盘点表打印（A4，M5 遗留补齐）
  { path: '/inventory/stocktake/print/:id', component: () => import('@/pages/inventory/StocktakePrint.vue') },
  // 客户对账单打印（A4，2026-09-24 客户域增强③）：window.print 输出，浏览器另存 PDF 即导出
  { path: '/customer/statement/:id', component: () => import('@/pages/partner/Statement.vue') },

  {
    path: '/',
    component: MainLayout,
    children: [
      { path: '', name: 'Dashboard', meta: { title: '首页' }, component: () => import('@/pages/Dashboard.vue') },
      {
        path: '/change-password',
        name: 'ChangePassword',
        meta: { title: '修改密码' },
        component: () => import('@/pages/ChangePassword.vue'),
      },

      // 基础资料（M2）
      { path: '/product/list', name: 'ProductList', meta: { title: '商品列表' }, component: () => import('@/pages/product/List.vue') },
      // 商品新建/编辑/复制为独立页面（2026-09-09 由抽屉改为整页；复制经 ?copy=<id>）
      { path: '/product/create', name: 'ProductCreate', meta: { title: '新增商品', cacheName: 'ProductForm' }, component: () => import('@/pages/product/Form.vue') },
      { path: '/product/edit/:id', name: 'ProductEdit', meta: { title: '编辑商品', cacheName: 'ProductForm' }, component: () => import('@/pages/product/Form.vue') },
      // 商品分类维护并入商品列表页左栏 category-panel（2026-09-09，独立分类页已移除）
      { path: '/product/brand', name: 'ProductBrand', meta: { title: '品牌管理' }, component: () => import('@/pages/product/Brand.vue') },
      { path: '/product/unit', name: 'ProductUnit', meta: { title: '单位管理' }, component: () => import('@/pages/product/Unit.vue') },

      // 采购（M3）
      { path: '/purchase/list', name: 'PurchaseList', meta: { title: '采购单' }, component: () => import('@/pages/purchase/List.vue') },
      { path: '/purchase/create', name: 'PurchaseCreate', meta: { title: '采购开单', cacheName: 'PurchaseForm' }, component: () => import('@/pages/purchase/Form.vue') },
      { path: '/purchase/edit/:id', name: 'PurchaseEdit', meta: { title: '编辑采购单', cacheName: 'PurchaseForm' }, component: () => import('@/pages/purchase/Form.vue') },
      { path: '/purchase/:id/confirm', name: 'PurchaseConfirm', meta: { title: '采购到货确认' }, component: () => import('@/pages/purchase/Confirm.vue') },
      { path: '/purchase/return', name: 'PurchaseReturn', meta: { title: '采购退货' }, component: () => import('@/pages/purchase/Return.vue') },
      // 供应商（2026-09-08 从资料菜单挪入采购；页面文件 2026-09-10 移至 pages/partner；2026-09-23 后端迁 /api/partner/* 与 partner.* 权限码）
      { path: '/purchase/supplier', name: 'SupplierList', meta: { title: '供应商' }, component: () => import('@/pages/partner/Supplier.vue') },
      // 供应商页面表单（2026-09-15 由弹窗改为页面，与商品表单同模式）
      { path: '/purchase/supplier/create', name: 'SupplierCreate', meta: { title: '新增供应商', cacheName: 'PartnerForm', kind: 'supplier' }, component: () => import('@/pages/partner/PartnerForm.vue') },
      { path: '/purchase/supplier/edit/:id', name: 'SupplierEdit', meta: { title: '编辑供应商', cacheName: 'PartnerForm', kind: 'supplier' }, component: () => import('@/pages/partner/PartnerForm.vue') },

      // 客户（2026-09-08 从资料/菜单独立为一级菜单；页面文件 2026-09-10 移至 pages/partner；2026-09-23 后端迁 /api/partner/* 与 partner.* 权限码）
      { path: '/customer', name: 'CustomerList', meta: { title: '客户' }, component: () => import('@/pages/partner/Customer.vue') },
      // 客户页面表单（2026-09-15 由弹窗改为页面，与商品表单同模式）
      { path: '/customer/create', name: 'CustomerCreate', meta: { title: '新增客户', cacheName: 'PartnerForm', kind: 'customer' }, component: () => import('@/pages/partner/PartnerForm.vue') },
      { path: '/customer/edit/:id', name: 'CustomerEdit', meta: { title: '编辑客户', cacheName: 'PartnerForm', kind: 'customer' }, component: () => import('@/pages/partner/PartnerForm.vue') },

      // 销售（M4）
      { path: '/sale/pos', name: 'SalePos', meta: { title: '销售开单' }, component: () => import('@/pages/sale/Pos.vue') },
      { path: '/sale/list', name: 'SaleList', meta: { title: '销售单' }, component: () => import('@/pages/sale/List.vue') },
      // 销售单详情（2026-09-28 由抽屉改整页）：页签以 fullPath 成签，KeepAlive 共享组件实例、路由参数变化重取
      { path: '/sale/detail/:id', name: 'SaleDetail', meta: { title: '销售单详情' }, component: () => import('@/pages/sale/Detail.vue') },
      { path: '/sale/edit/:id', name: 'SaleEdit', meta: { title: '编辑销售单' }, component: () => import('@/pages/sale/Edit.vue') },
      { path: '/sale/return', name: 'SaleReturn', meta: { title: '销售退货' }, component: () => import('@/pages/sale/Return.vue') },

      // 库存（M5）
      { path: '/inventory/stock', name: 'InventoryStock', meta: { title: '实时库存' }, component: () => import('@/pages/inventory/Stock.vue') },
      { path: '/inventory/records', name: 'InventoryRecords', meta: { title: '出入库流水' }, component: () => import('@/pages/inventory/Records.vue') },
      { path: '/inventory/stocktake', name: 'InventoryStocktake', meta: { title: '库存盘点' }, component: () => import('@/pages/inventory/Stocktake.vue') },
      { path: '/inventory/warning', name: 'InventoryWarning', meta: { title: '库存预警' }, component: () => import('@/pages/inventory/Warning.vue') },
      { path: '/inventory/adjust', name: 'InventoryAdjust', meta: { title: '库存调整' }, component: () => import('@/pages/inventory/Adjust.vue') },

      // 资金（M5）
      { path: '/fund/receivable', name: 'FundReceivable', meta: { title: '应收' }, component: () => import('@/pages/fund/Receivable.vue') },
      { path: '/fund/payable', name: 'FundPayable', meta: { title: '应付' }, component: () => import('@/pages/fund/Payable.vue') },
      { path: '/fund/records', name: 'FundRecords', meta: { title: '收付款记录' }, component: () => import('@/pages/fund/Records.vue') },

      // 报表（M6）
      {
        path: '/report/inventory-summary',
        name: 'ReportInventorySummary',
        meta: { title: '库存汇总' },
        component: () => import('@/pages/report/InventorySummary.vue'),
      },
      { path: '/report/sales', name: 'ReportSales', meta: { title: '销售报表' }, component: () => import('@/pages/report/Sales.vue') },
      { path: '/report/purchase', name: 'ReportPurchase', meta: { title: '采购报表' }, component: () => import('@/pages/report/Purchase.vue') },

      // 系统（M1 收尾：真实页面）
      { path: '/system/user', name: 'SystemUser', meta: { title: '用户管理' }, component: () => import('@/pages/system/User.vue') },
      { path: '/system/log', name: 'SystemLog', meta: { title: '操作日志' }, component: () => import('@/pages/system/Log.vue') },

      // 开发用演示页（无菜单入口，URL 直达；迭代开单表格需求用）
      { path: '/dev/entry-table', name: 'DevEntryTable', meta: { title: '开单表格演示', hideTab: true }, component: () => import('@/pages/dev/EntryTableDemo.vue') },
      { path: '/dev/pro-table', name: 'DevProTable', meta: { title: '统一表格演示', hideTab: true }, component: () => import('@/pages/dev/ProTableDemo.vue') },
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

// 路由守卫：未登录一律跳 /login（frontend.md）
router.beforeEach((to) => {
  const auth = useAuthStore();
  if (to.path !== '/login' && !auth.token) {
    return { path: '/login', replace: true };
  }
});

export default router;
