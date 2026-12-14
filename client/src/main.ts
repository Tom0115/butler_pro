import App from './App.vue';
import { assertNavRegistry } from './app/nav-registry';
import { router } from './app/router';
import './styles/index.css';

assertNavRegistry();

createApp(App).use(createPinia()).use(router).mount('#app');
