import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { Spin } from 'antd';
import MainLayout from './components/layout/main-layout';
import { useAuthStore } from './store/auth';

const LoginPage = lazy(() => import('./pages/login'));
const ChangePasswordPage = lazy(() => import('./pages/change-password'));
const DashboardPage = lazy(() => import('./pages/dashboard'));
const UserManagePage = lazy(() => import('./pages/system/user'));
const OperationLogPage = lazy(() => import('./pages/system/log'));
const BrandPage = lazy(() => import('./pages/product/brand'));
const UnitPage = lazy(() => import('./pages/product/unit'));
const CategoryPage = lazy(() => import('./pages/product/category'));
const ProductListPage = lazy(() => import('./pages/product/list'));
const SupplierPage = lazy(() => import('./pages/product/supplier'));
const CustomerPage = lazy(() => import('./pages/product/customer'));
const PurchaseListPage = lazy(() => import('./pages/purchase/list'));
const PurchaseFormPage = lazy(() => import('./pages/purchase/form'));
const PurchaseConfirmPage = lazy(() => import('./pages/purchase/confirm'));
const PurchaseReturnPage = lazy(() => import('./pages/purchase/return'));
const SalePosPage = lazy(() => import('./pages/sale/pos'));
const SaleListPage = lazy(() => import('./pages/sale/list'));
const SaleEditPage = lazy(() => import('./pages/sale/edit'));
const SaleReturnPage = lazy(() => import('./pages/sale/return'));
const SalePrintPage = lazy(() => import('./pages/sale/print'));
const SaleReturnPrintPage = lazy(() => import('./pages/sale/print-return'));
const PurchasePrintPage = lazy(() => import('./pages/purchase/print'));
const StocktakePrintPage = lazy(() => import('./pages/inventory/stocktake-print'));
const ReceivablePage = lazy(() => import('./pages/fund/receivable'));
const PayablePage = lazy(() => import('./pages/fund/payable'));
const FundRecordsPage = lazy(() => import('./pages/fund/records'));
const StocktakePage = lazy(() => import('./pages/inventory/stocktake'));
const InventoryRecordsPage = lazy(() => import('./pages/inventory/records'));
const StockWarningPage = lazy(() => import('./pages/inventory/warning'));
const StockPage = lazy(() => import('./pages/inventory/stock'));
const InventoryAdjustPage = lazy(() => import('./pages/inventory/adjust'));
const InventorySummaryReportPage = lazy(() => import('./pages/report/inventory-summary'));
const SalesReportPage = lazy(() => import('./pages/report/sales'));
const PurchaseReportPage = lazy(() => import('./pages/report/purchase'));

const Loading = () => (
  <div style={{ display: 'flex', justifyContent: 'center', padding: 80 }}>
    <Spin size="large" />
  </div>
);

/** 路由守卫：未登录一律跳 /login（9.4） */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const token = useAuthStore((s) => s.token);
  if (!token) return <Navigate to="/login" replace />;
  return children;
}

export default function Router() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* 送货单打印：独立布局（无侧边栏，241×140 纸张） */}
        <Route
          path="/sale/print/:id"
          element={
            <RequireAuth>
              <SalePrintPage />
            </RequireAuth>
          }
        />
        <Route
          path="/sale/return/print/:id"
          element={
            <RequireAuth>
              <SaleReturnPrintPage />
            </RequireAuth>
          }
        />
        {/* 采购单打印/导出长图（A4） */}
        <Route
          path="/purchase/print/:id"
          element={
            <RequireAuth>
              <PurchasePrintPage />
            </RequireAuth>
          }
        />
        {/* 盘点表打印（A4，M5 遗留补齐） */}
        <Route
          path="/inventory/stocktake/print/:id"
          element={
            <RequireAuth>
              <StocktakePrintPage />
            </RequireAuth>
          }
        />
        <Route
          element={
            <RequireAuth>
              <MainLayout />
            </RequireAuth>
          }
        >
          <Route path="/" element={<DashboardPage />} />
          <Route path="/change-password" element={<ChangePasswordPage />} />

          {/* 基础资料（M2） */}
          <Route path="/product" element={<Navigate to="/product/list" replace />} />
          <Route path="/product/list" element={<ProductListPage />} />
          {/* 菜单"新增商品"快捷入口：进列表页并自动打开新建抽屉 */}
          <Route
            path="/product/create"
            element={<Navigate to="/product/list?create=1" replace />}
          />
          <Route path="/product/category" element={<CategoryPage />} />
          <Route path="/product/brand" element={<BrandPage />} />
          <Route path="/product/unit" element={<UnitPage />} />
          <Route path="/product/supplier" element={<SupplierPage />} />
          {/* 菜单"新增供应商"快捷入口：进列表页并自动打开新建弹窗 */}
          <Route
            path="/product/supplier/create"
            element={<Navigate to="/product/supplier?create=1" replace />}
          />
          <Route path="/product/customer" element={<CustomerPage />} />
          <Route
            path="/product/customer/create"
            element={<Navigate to="/product/customer?create=1" replace />}
          />

          {/* 采购（M3） */}
          <Route path="/purchase" element={<Navigate to="/purchase/list" replace />} />
          <Route path="/purchase/list" element={<PurchaseListPage />} />
          <Route path="/purchase/create" element={<PurchaseFormPage />} />
          <Route path="/purchase/edit/:id" element={<PurchaseFormPage />} />
          <Route path="/purchase/:id/confirm" element={<PurchaseConfirmPage />} />
          <Route path="/purchase/return" element={<PurchaseReturnPage />} />

          {/* 销售（M4） */}
          <Route path="/sale" element={<Navigate to="/sale/pos" replace />} />
          <Route path="/sale/pos" element={<SalePosPage />} />
          <Route path="/sale/list" element={<SaleListPage />} />
          <Route path="/sale/edit/:id" element={<SaleEditPage />} />
          <Route path="/sale/return" element={<SaleReturnPage />} />

          {/* 库存（M5） */}
          <Route path="/inventory" element={<Navigate to="/inventory/stock" replace />} />
          <Route path="/inventory/stock" element={<StockPage />} />
          <Route path="/inventory/records" element={<InventoryRecordsPage />} />
          <Route path="/inventory/stocktake" element={<StocktakePage />} />
          <Route path="/inventory/warning" element={<StockWarningPage />} />
          <Route path="/inventory/adjust" element={<InventoryAdjustPage />} />

          {/* 资金（M5） */}
          <Route path="/fund" element={<Navigate to="/fund/receivable" replace />} />
          <Route path="/fund/receivable" element={<ReceivablePage />} />
          <Route path="/fund/payable" element={<PayablePage />} />
          <Route path="/fund/records" element={<FundRecordsPage />} />

          {/* 报表（M6） */}
          <Route path="/report" element={<Navigate to="/report/inventory-summary" replace />} />
          <Route path="/report/inventory-summary" element={<InventorySummaryReportPage />} />
          <Route path="/report/sales" element={<SalesReportPage />} />
          <Route path="/report/purchase" element={<PurchaseReportPage />} />

          {/* 系统（M1 收尾：真实页面） */}
          <Route path="/system" element={<Navigate to="/system/user" replace />} />
          <Route path="/system/user" element={<UserManagePage />} />
          <Route path="/system/log" element={<OperationLogPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
