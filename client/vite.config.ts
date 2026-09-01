import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
