import { hasDirtyTabGuard } from './tab-guard';

const UNLOAD_PROMPT = '当前页签有未保存的修改';
let installed = false;

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (!hasDirtyTabGuard()) return;
  event.preventDefault();
  event.returnValue = UNLOAD_PROMPT;
}

export function installTabUnloadGuard(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('beforeunload', onBeforeUnload);
}
