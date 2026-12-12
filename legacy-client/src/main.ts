import piniaPluginPersistedstate from 'pinia-plugin-persistedstate';
import { VueQueryPlugin } from '@tanstack/vue-query';
import App from './App.vue';
import router from './router';
import { queryClient } from './api/query-client';
import { toastError } from './api/toast';
import { createErrorGuard } from './utils/global-errors';
import { isChunkLoadError } from './utils/chunk-reload';
import './styles/index.css';

// 语义 token（--bp-*/--tbl-*）经 styles/theme-vars.css 静态注入（生成物随构建
// 打包，构建期已就位——无运行时注入时序问题）

const pinia = createPinia();
pinia.use(piniaPluginPersistedstate);

const app = createApp(App);

// 全局错误兜底（2026-10-23，P1）：chunk 拿不到 → 整页重载一次；其余运行时异常 →
// 落日志 + 一句人话。逻辑与去重/闸门在 utils/global-errors.ts，这里只做接线
const guard = createErrorGuard({
  notify: toastError,
  // sessionStorage 在沙箱 iframe / 隐私模式下连读取都可能抛，取不到就用内存兜底
  storage: (() => {
    try {
      return window.sessionStorage;
    } catch {
      const mem = new Map<string, string>();
      return {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => void mem.set(k, v),
      };
    }
  })(),
  reload: () => window.location.reload(),
});

// 懒加载 chunk 404（发版后旧标签页点菜单）：Vue Router 把异步组件加载失败送给 onError
router.onError((err, to) => {
  if (isChunkLoadError(err)) guard.handleChunkError(err);
  else guard.reportUnexpected(err, `router:${to.fullPath}`);
});

// Vite 的资源预载失败事件：preventDefault 后 Vite 不再把原错重抛一遍，
// 由我们统一接管（否则控制台两条红字 + 页面无反应）
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  guard.handleChunkError((event as Event & { payload?: unknown }).payload);
});

// 组件外同步异常（定时器回调、原生事件监听器）不会进 Vue 的 errorHandler
window.addEventListener('unhandledrejection', (event) => {
  guard.reportUnexpected(event.reason, 'unhandledrejection');
});
window.addEventListener('error', (event) => {
  // 资源加载失败也走 'error'，但那类事件的 error 为 null（img/script 404），
  // 不是应用异常，跳过——chunk 404 已由 preloadError / router.onError 接管
  if (event.error) guard.reportUnexpected(event.error, 'window.error');
});

// 组件内异常（渲染、生命周期、事件处理器）：AppErrorBoundary 兜渲染期白屏，
// 这里兜「有报错但界面没反应」的那类
app.config.errorHandler = (err, _instance, info) => {
  guard.reportUnexpected(err, `vue:${info}`);
};

app.use(pinia);
app.use(router);
app.use(VueQueryPlugin, { queryClient });
app.mount('#app');
