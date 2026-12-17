import App from './App.vue';
import { assertNavRegistry } from './app/nav/registry';
import { router } from './app/router';
import { assertRouteTables } from './app/route-defs.validation';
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

createApp(App).use(createPinia()).use(router).mount('#app');
