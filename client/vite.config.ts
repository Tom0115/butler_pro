import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import AutoImport from 'unplugin-auto-import/vite';
import Components from 'unplugin-vue-components/vite';
import { NaiveUiResolver } from 'unplugin-vue-components/resolvers';

export default defineConfig({
  plugins: [
    tailwindcss(),
    vue(),
    AutoImport({
      // naive-ui 不进预设：组件经 unplugin-vue-components 自动注册，
      // message/dialog 等按约定只走 discrete API（9.4），业务代码零使用
      imports: ['vue', 'pinia', 'vue-router'],
      // 默认 append 模式对旧声明做并集、永不清理过期条目，改为按当前配置全量重写
      dtsMode: 'overwrite',
      // 生成类型声明文件
      dts: 'src/auto-imports.d.ts',
    }),
    Components({
      resolvers: [NaiveUiResolver()],
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // workspace 契约包的 dist 重建频繁，排除出预构建缓存——
  // 否则 deps 缓存陈旧会导致新端点 undefined（见 AGENTS.md 9.9 ⑦）；
  // money-core 同理（契约包依赖它，前端展示适配层也直接消费）
  optimizeDeps: {
    exclude: ['@butler/api-contracts', '@butler/money-core'],
  },
  server: {
    // 5600 与 AGENTS.md 文档口径一致；端口落入 Windows 动态保留段会 listen EACCES
    // （见 AGENTS.md 坑 ⑥，保留段每次重启漂移），撞上时用 netsh 查段后换段外端口
    port: 5600,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
