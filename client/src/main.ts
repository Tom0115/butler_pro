import { VueQueryPlugin } from '@tanstack/vue-query';
import App from './App.vue';
import { registerSessionPort } from './api/session';
import { LOGIN_PATH, LOGIN_ROUTE_NAME, sanitizeLoginRedirect } from './app/login-route';
import { assertNavRegistry } from './app/nav/registry';
import { router } from './app/router';
import { assertRouteTables } from './app/route-defs.validation';
import { clearSessionState } from './app/session-end';
import { queryClient } from './query/client';
import { useAuthStore } from './stores/auth';
import './styles/index.css';

assertRouteTables();
assertNavRegistry();

const CHUNK_RELOAD_KEY = 'butler-chunk-reload-at';
const CHUNK_RELOAD_WINDOW_MS = 15000;
let memoryReloadAt = 0;

function autoReloadGate(): boolean {
  let last = memoryReloadAt;
  try {
    last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0);
    memoryReloadAt = last;
  } catch {
    last = memoryReloadAt;
  }
  if (Date.now() - last <= CHUNK_RELOAD_WINDOW_MS) return false;
  const at = Date.now();
  memoryReloadAt = at;
  try {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(at));
  } catch {
    memoryReloadAt = at;
  }
  return true;
}

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  if (autoReloadGate()) location.reload();
});

const pinia = createPinia();
const app = createApp(App);
app.use(pinia);
app.use(VueQueryPlugin, { queryClient });

const authStore = useAuthStore(pinia);
let handlingUnauthorized = false;

registerSessionPort({
  getToken: () => authStore.token,
  onUnauthorized: () => {
    if (handlingUnauthorized) return;
    handlingUnauthorized = true;
    clearSessionState();
    const current = router.currentRoute.value.fullPath;
    if (sanitizeLoginRedirect(current)) {
      void router
        .replace({ name: LOGIN_ROUTE_NAME, query: { redirect: current } })
        .catch(() => {
          window.location.assign(`${LOGIN_PATH}?redirect=${encodeURIComponent(current)}`);
        })
        .finally(() => {
          handlingUnauthorized = false;
        });
      return;
    }
    handlingUnauthorized = false;
  },
});

app.use(router).mount('#app');
