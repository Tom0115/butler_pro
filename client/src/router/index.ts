import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuthStore } from '@/store/auth';
import { useTabbarStore } from '@/store/tabbar';
import { tabGuardOf } from '@/composables/tab-guard';
import MainLayout from '@/components/layout/AppLayout.vue';

declare module 'vue-router' {
  interface RouteMeta {
    /** 页签标题（tab-bar 展示）；原则 = 与菜单入口标题一致（认知连续） */
    title?: string;
    /** 同一组件挂多条路由（新增/编辑）时指明组件名作缓存钥匙；缺省 = 路由 name */
    cacheName?: string;
    /** 页签归一键（2026-10-09 编辑类页面单实例定稿）：同键路由共享一个页签与一个 KeepAlive
     *  实例——换路由参数 = 原位替换内容不新开签（tab-bar.openTab 归一 + AppLayout 渲染键）。
     *  适用 = 编辑/工作台类页面（编辑商品、编辑客户、销售开单）；只读详情页保持 fullPath
     *  多签（对比场景成立）。组件须自行响应路由参数变化重装载（表单回填 watch route） */
    tabKey?: string;
    /** 不入页签、不入 KeepAlive 缓存（如 /dev 演示页） */
    hideTab?: boolean;
    /** PartnerForm 专用：客户表单形态（无供应商形态，保留联合类型兼容历史页签） */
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
  // 盘点表打印（A4，M5 遗留补齐）
  { path: '/inventory/stocktake/print/:id', component: () => import('@/pages/inventory/StocktakePrint.vue') },
  // 客户对账单打印票样（A4，2026-10-15）：由对账单工作台「打印 / 导出 PDF」按钮唤起
  { path: '/customer/statement/print', component: () => import('@/pages/fund/StatementPrint.vue') },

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
      // 商品新建/编辑/复制为独立页面（2026-09-09 由抽屉改为整页；复制经 ?copy=<id>）；
      // tabKey 单实例（2026-10-09）：新增（含复制）与编辑各一个签，换商品 = 原签替换内容
      { path: '/product/create', name: 'ProductCreate', meta: { title: '新增商品', cacheName: 'ProductForm', tabKey: 'ProductCreate' }, component: () => import('@/pages/product/Form.vue') },
      { path: '/product/edit/:id', name: 'ProductEdit', meta: { title: '编辑商品', cacheName: 'ProductForm', tabKey: 'ProductEdit' }, component: () => import('@/pages/product/Form.vue') },
      // 商品分类维护并入商品列表页左栏 category-panel（2026-09-09，独立分类页已移除）
      { path: '/product/brand', name: 'ProductBrand', meta: { title: '品牌管理' }, component: () => import('@/pages/product/Brand.vue') },
      { path: '/product/unit', name: 'ProductUnit', meta: { title: '单位管理' }, component: () => import('@/pages/product/Unit.vue') },

      // 客户（2026-09-08 从资料/菜单独立为一级菜单；页面文件 2026-09-10 移至 pages/partner；2026-09-23 后端迁 /api/partner/* 与 partner.* 权限码）
      { path: '/customer', name: 'CustomerList', meta: { title: '客户管理' }, component: () => import('@/pages/partner/Customer.vue') },
      // 客户页面表单（2026-09-15 由弹窗改为页面，与商品表单同模式）；tabKey 单实例同商品表单
      { path: '/customer/create', name: 'CustomerCreate', meta: { title: '新增客户', cacheName: 'PartnerForm', kind: 'customer', tabKey: 'CustomerCreate' }, component: () => import('@/pages/partner/PartnerForm.vue') },
      { path: '/customer/edit/:id', name: 'CustomerEdit', meta: { title: '编辑客户', cacheName: 'PartnerForm', kind: 'customer', tabKey: 'CustomerEdit' }, component: () => import('@/pages/partner/PartnerForm.vue') },
      // 客户对账单工作台（2026-10-15 二轮，管家婆式查询页）：期间/客户/显示明细筛选 +
      // 单据级分页表格（期初首行+商品明细展开）+ 收款/打印票样/导出；抽屉/菜单双入口
      { path: '/customer/statement', name: 'CustomerStatement', meta: { title: '客户对账单' }, component: () => import('@/pages/fund/Statement.vue') },

      // 销售（M4）：POS 页签归一（tabKey）——新单/复制/编辑三模式共享「销售开单」一个签
      //（此前 /sale/pos、?copyFrom=51、?edit=52 各成一签，签栏拥挤；换单走装载键守卫复位重灌）
      { path: '/sale/pos', name: 'SalePos', meta: { title: '销售开单', tabKey: 'SalePos' }, component: () => import('@/pages/sale/Pos.vue') },
      { path: '/sale/list', name: 'SaleList', meta: { title: '销售单列表' }, component: () => import('@/pages/sale/List.vue') },
      // 销售单详情（2026-09-28 由抽屉改整页）：页签以 fullPath 成签，KeepAlive 共享组件实例、路由参数变化重取
      { path: '/sale/detail/:id', name: 'SaleDetail', meta: { title: '销售单详情' }, component: () => import('@/pages/sale/Detail.vue') },
      // 编辑随 Edit.vue 退役（2026-10-08 单据工作台定稿）：编辑/复制都走 POS 三模式
      { path: '/sale/edit/:id', redirect: (to) => ({ path: '/sale/pos', query: { edit: to.params.id } }) },
      // 销售退货（2026-10-09 换货退役定稿：纯退货单，换货 = 退货 + 重开销售单）——
      // 三件套对齐销售模块平铺命名（/sale/list、/sale/pos 同款）：列表 / 开单（整页 POS
      // 形态，tabKey 归一——?from= 换原单原位替换不裂签）/ 详情（fullPath 成签多单并行）
      { path: '/sale/return-list', name: 'SaleReturnList', meta: { title: '销售退货单列表' }, component: () => import('@/pages/sale/Return.vue') },
      { path: '/sale/return-create', name: 'SaleReturnCreate', meta: { title: '退货开单', tabKey: 'SaleReturnCreate' }, component: () => import('@/pages/sale/ReturnCreate.vue') },
      { path: '/sale/return-detail/:id', name: 'SaleReturnDetail', meta: { title: '退货单详情' }, component: () => import('@/pages/sale/ReturnDetail.vue') },
      // 旧路由平迁（2026-10-09 命名定稿）：书签/页签 fullPath 兜底，防死链
      { path: '/sale/return', redirect: '/sale/return-list' },
      { path: '/sale/return/create', redirect: (to) => ({ path: '/sale/return-create', query: to.query }) },
      { path: '/sale/return/detail/:id', redirect: (to) => `/sale/return-detail/${to.params.id}` },

      // 采购进货（2026-10-13 最小回归）：列表 + 开单两页（低频不需要详情整页——查看走
      // 列表抽屉）；开单 tabKey 归一——新增/编辑（?edit=<id>）共享「进货开单」一个签，
      // 换单 = 原签替换内容（销售 POS 同款惯例）
      { path: '/purchase/list', name: 'PurchaseList', meta: { title: '进货单列表' }, component: () => import('@/pages/purchase/List.vue') },
      { path: '/purchase/create', name: 'PurchaseCreate', meta: { title: '进货开单', tabKey: 'PurchaseCreate' }, component: () => import('@/pages/purchase/Form.vue') },

      // 资金往来（2026-10-15 收款单页面化）：列表 + 开单两页；开单 tabKey 归一——
      // 新增（?customerId= 预选客户）与编辑（?edit=<id>）共享「收款开单」一个签
      //（进货开单同款惯例）；收款单只增不改已放开为未作废可编辑，作废留痕不变
      { path: '/fund/payment/list', name: 'PaymentList', meta: { title: '收款单列表' }, component: () => import('@/pages/fund/PaymentList.vue') },
      { path: '/fund/payment/create', name: 'PaymentCreate', meta: { title: '收款开单', tabKey: 'PaymentCreate' }, component: () => import('@/pages/fund/PaymentForm.vue') },

      // 库存（M5）
      { path: '/inventory/stock', name: 'InventoryStock', meta: { title: '实时库存' }, component: () => import('@/pages/inventory/Stock.vue') },
      { path: '/inventory/records', name: 'InventoryRecords', meta: { title: '出入库流水' }, component: () => import('@/pages/inventory/Records.vue') },
      { path: '/inventory/stocktake', name: 'InventoryStocktake', meta: { title: '库存盘点' }, component: () => import('@/pages/inventory/Stocktake.vue') },
      // 盘点单详情（2026-10-12 由明细抽屉改整页，建单直达）：fullPath 成签多单并行，KeepAlive 共享实例按路由参数重取（与销售详情同模式）
      { path: '/inventory/stocktake/:id', name: 'InventoryStocktakeDetail', meta: { title: '盘点单详情' }, component: () => import('@/pages/inventory/StocktakeDetail.vue') },

      // 报表（M6）
      {
        path: '/report/inventory-summary',
        name: 'ReportInventorySummary',
        meta: { title: '库存汇总' },
        component: () => import('@/pages/report/InventorySummary.vue'),
      },
      { path: '/report/sales', name: 'ReportSales', meta: { title: '销售报表' }, component: () => import('@/pages/report/Sales.vue') },

      // 系统（M1 收尾：真实页面）
      { path: '/system/user', name: 'SystemUser', meta: { title: '用户管理' }, component: () => import('@/pages/system/User.vue') },
      { path: '/system/log', name: 'SystemLog', meta: { title: '操作日志' }, component: () => import('@/pages/system/Log.vue') },

      // 开发用演示页（无菜单入口，URL 直达；迭代统一表格需求用）
      // 仅 dev 注册（2026-10-20）：生产包不再产出 ProTableDemo chunk；e2e pro-table
      // 走独立 vite dev 实例（5720），DEV=true 仍可达，护栏不受影响。
      ...(import.meta.env.DEV
        ? [
            {
              path: '/dev/pro-table',
              name: 'DevProTable',
              meta: { title: '统一表格演示', hideTab: true },
              component: () => import('@/pages/dev/ProTableDemo.vue'),
            } satisfies RouteRecordRaw,
          ]
        : []),
    ],
  },

  // 模块根路径统一跳首个子页
  { path: '/product', redirect: '/product/list' },
  { path: '/sale', redirect: '/sale/pos' },
  { path: '/purchase', redirect: '/purchase/list' },
  { path: '/fund', redirect: '/fund/payment/list' },
  { path: '/inventory', redirect: '/inventory/stock' },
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

// 归一签换单守卫（2026-10-09）：目标为 tabKey 路由且该键现场有未保存内容时弹确认
//（导航可能从任何页发起——列表点修改/复制，组件内守卫覆盖不了；检查器由页面组件
// 经 registerTabGuard 上报，见 composables/tab-guard.ts）。回访自己的归一签
//（to === 该签当前 fullPath，如点签回来看现场）无替换语义，直接放行
router.beforeEach(async (to) => {
  const key = to.meta.tabKey;
  if (!key) return true;
  const tabbar = useTabbarStore();
  if (tabbar.tabs.some((t) => t.tabKey === key && t.fullPath === to.fullPath)) return true;
  const check = tabGuardOf(key);
  if (!check) return true;
  return await check();
});

export default router;
