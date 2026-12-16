import type { Ref } from 'vue';
import { registerTabGuard } from './tab-guard';

export function useTabDirtyGuard(identity: string, dirty: Ref<boolean>): void {
  registerTabGuard(identity, () => dirty.value);
}
