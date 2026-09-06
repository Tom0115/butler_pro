import { useEffect } from 'react';
import { BrowserRouter } from 'react-router';
import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setMessageInstance } from './api/message-bridge';
import { ErrorBoundary } from './components/error-boundary';
import Router from './router';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: false }, // 9.4：mutation 绝不自动重试
  },
});

/** App 外壳：AntD App 上下文（message 实例桥接给拦截器）+ 路由 + 错误边界 */
export default function App() {
  const { message } = AntdApp.useApp();

  useEffect(() => {
    setMessageInstance(message); // B2 错误提示桥
  }, [message]);

  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <BrowserRouter>
          <Router />
        </BrowserRouter>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
