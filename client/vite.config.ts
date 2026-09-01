import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // workspace 契约包的 dist 重建频繁，排除出预构建缓存——
  // 否则 deps 缓存陈旧会导致新端点 undefined（见 AGENTS.md 9.9 ⑦）
  optimizeDeps: {
    exclude: ['@butler/api-contracts'],
  },
  server: {
    // 5173 落入 Windows 动态保留端口段时 listen EACCES（见 AGENTS.md 9.9 ⑥），固定用 5600
    port: 5600,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
