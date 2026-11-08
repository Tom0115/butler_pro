import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import AutoImport from 'unplugin-auto-import/vite';
import Components from 'unplugin-vue-components/vite';
import { NaiveUiResolver } from 'unplugin-vue-components/resolvers';
import { butlerThemeVars } from './scripts/theme-vars-plugin.ts';

export default defineConfig({
  plugins: [
    // tokens → theme-vars.css 的 dev 联动（启动生成 + tokens 变更时重生成）
    butlerThemeVars(),
    tailwindcss(),
    vue(),
    AutoImport({
      // naive-ui 不进预设：组件经 unplugin-vue-components 自动注册，
      // message/dialog 等按约定只走 discrete API（docs/conventions/frontend.md），业务代码零使用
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
  // 否则 deps 缓存陈旧会导致新端点 undefined（见 docs/archive/pitfalls.md ⑦）；
  // money-core 同理（契约包依赖它，前端展示适配层也直接消费）
  optimizeDeps: {
    exclude: ['@butler/api-contracts', '@butler/money-core'],
  },
  server: {
    // dev 固定 5700（自 5600 迁移）：5600/5620 曾落入 Hyper-V 动态保留段 5533-5632，启动即
    // EACCES，见 docs/archive/pitfalls.md 坑 ⑥；保留段每次重启漂移，撞上时 netsh 查段后换段外端口。
    // strictPort：撞段时启动即失败而非静默漂到别的端口——5 个 e2e config 的 baseURL 钉死
    // 5700，静默漂移会让整个护栏族指向无人监听的端口，且只表现为「连不上」不像启动错误。
    port: 5700,
    strictPort: true,
    proxy: {
      '/api': {
        // 代理目标支持环境变量覆盖（坑 ⑥ 同族：server 的 3000 也可能落入保留段，
        // 此时 server/.env 换段外端口，dev 命令带 VITE_API_TARGET=http://localhost:<port> 即可）
        target: process.env.VITE_API_TARGET || 'http://localhost:3300',
        changeOrigin: true,
      },
    },
  },
});
