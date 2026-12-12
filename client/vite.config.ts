import { fileURLToPath, URL } from 'node:url';
import { AntdvNextResolver } from '@antdv-next/auto-import-resolver';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import AutoImport from 'unplugin-auto-import/vite';
import Components from 'unplugin-vue-components/vite';
import { defineConfig } from 'vite';
import { butlerThemeVars } from './scripts/theme-vars-plugin.ts';

export default defineConfig({
  plugins: [
    butlerThemeVars(),
    tailwindcss(),
    vue(),
    AutoImport({
      imports: ['vue', 'pinia', 'vue-router'],
      dtsMode: 'overwrite',
      dts: 'src/auto-imports.d.ts',
    }),
    Components({
      resolvers: [AntdvNextResolver()],
      dts: 'src/components.d.ts',
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5700,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://localhost:3300',
        changeOrigin: true,
      },
    },
  },
});
