import piniaPluginPersistedstate from 'pinia-plugin-persistedstate';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import App from './App.vue';
import router from './router';
import './styles/index.css';

// 语义 token（--bp-*/--tbl-*）经 styles/theme-vars.css 静态注入（生成物随构建
// 打包，构建期已就位——无运行时注入时序问题）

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
