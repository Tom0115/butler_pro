import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { Spin } from 'antd';
import MainLayout from './components/main-layout';
import { useAuthStore } from './store/auth';

const LoginPage = lazy(() => import('./pages/login'));
const ChangePasswordPage = lazy(() => import('./pages/change-password'));
const DashboardPage = lazy(() => import('./pages/dashboard'));
const PlaceholderPage = lazy(() => import('./components/placeholder'));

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
        <Route
          element={
            <RequireAuth>
              <MainLayout />
            </RequireAuth>
          }
        >
          <Route path="/" element={<DashboardPage />} />
          <Route path="/change-password" element={<ChangePasswordPage />} />
          {/* 模块占位：M2 起逐个替换 */}
          <Route path="/product" element={<PlaceholderPage title="基础资料（M2）" />} />
          <Route path="/purchase" element={<PlaceholderPage title="采购管理（M3）" />} />
          <Route path="/sale" element={<PlaceholderPage title="销售管理（M4）" />} />
          <Route path="/inventory" element={<PlaceholderPage title="库存管理（M5）" />} />
          <Route path="/fund" element={<PlaceholderPage title="资金管理（M5）" />} />
          <Route path="/report" element={<PlaceholderPage title="报表统计（M6）" />} />
          <Route path="/system" element={<PlaceholderPage title="系统管理（M1 后半）" />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
