import { onScopeDispose, watch, type Ref } from 'vue';
import { dialog } from '@/api/toast';
import { registerTabGuard } from './tab-guard';

const UNLOAD_PROMPT = '当前页签有未保存的修改';

export function useTabDirtyGuard(key: string, dirty: Ref<boolean>): void {
  registerTabGuard(key, async () => {
    if (!dirty.value) return true;
    return await new Promise<boolean>((resolve) => {
      dialog.warning({
        title: '有未保存的修改',
        content: '离开将丢失当前页签的修改内容，确定放弃吗？',
        positiveText: '放弃修改',
        negativeText: '继续编辑',
        onPositiveClick: () => resolve(true),
        onNegativeClick: () => resolve(false),
        onClose: () => resolve(false),
        onMaskClick: () => resolve(false),
      });
    });
  });

  function warnUnload(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = UNLOAD_PROMPT;
  }

  watch(
    dirty,
    (value) => {
      if (value) window.addEventListener('beforeunload', warnUnload);
      else window.removeEventListener('beforeunload', warnUnload);
    },
    { immediate: true },
  );

  onScopeDispose(() => window.removeEventListener('beforeunload', warnUnload));
}
