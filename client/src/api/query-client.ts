import { QueryClient } from '@tanstack/vue-query';

// vue-query 客户端单例：main.ts 装配，组件外（打印回写等工具函数）也从此导入做
// 模块级缓存失效（frontend.md：写后按模块失效）
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: false }, // frontend.md：mutation 绝不自动重试
  },
});
