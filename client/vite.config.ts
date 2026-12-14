import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import AutoImport from 'unplugin-auto-import/vite';
import Components from 'unplugin-vue-components/vite';
import { NaiveUiResolver } from 'unplugin-vue-components/resolvers';
import { defineConfig, type Plugin } from 'vite';
import { renderThemeFiles } from './scripts/theme-vars-lib.ts';

function butlerThemeVars(): Plugin {
  const specDir = fileURLToPath(new URL('./src/styles/tokens/spec', import.meta.url));
  const engineDir = fileURLToPath(new URL('./src/styles/tokens/engine', import.meta.url));
  return {
    name: 'butler-theme-vars',
    buildStart() {
      renderThemeFiles();
    },
    configureServer(server) {
      const touched = (file: string) => {
        if (file.startsWith(specDir) || file.startsWith(engineDir)) {
          renderThemeFiles();
        }
      };
      server.watcher.on('add', touched);
      server.watcher.on('change', touched);
    },
  };
}

export default defineConfig({
  plugins: [
    butlerThemeVars(),
    AutoImport({
      imports: ['vue', 'pinia', 'vue-router'],
      dtsMode: 'overwrite',
      dts: 'src/auto-imports.d.ts',
    }),
    Components({
      resolvers: [NaiveUiResolver()],
      dts: 'src/components.d.ts',
    }),
    tailwindcss(),
    vue(),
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
