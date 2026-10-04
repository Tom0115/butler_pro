import piniaPluginPersistedstate from 'pinia-plugin-persistedstate';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import App from './App.vue';
import router from './router';
import { installThemeVars } from './styles/css-vars';
import './styles/index.css';

// 语义 token（--bp-*/--tbl-*）mount 前注入 :root——工具类经 @theme inline 编译为
// var() 引用，晚于首帧注入会闪无样式；必须先于 createApp 执行
installThemeVars();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: false }, // frontend.md：mutation 绝不自动重试
  },
});

const pinia = createPinia();
pinia.use(piniaPluginPersistedstate);

const app = createApp(App);
app.use(pinia);
app.use(router);
app.use(VueQueryPlugin, { queryClient });
app.mount('#app');
