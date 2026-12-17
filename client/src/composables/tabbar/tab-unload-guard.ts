import { hasDirtyTabGuard } from './tab-guard';

let installed = false;

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (!hasDirtyTabGuard()) return;
  event.preventDefault();
}

export function installTabUnloadGuard(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('beforeunload', onBeforeUnload);
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    window.removeEventListener('beforeunload', onBeforeUnload);
    installed = false;
  });
}
