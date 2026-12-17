import { dialog } from '@/api/toast';
import type { TabDiscardTarget } from '@/stores/tabbar/model';
import { createDiscardDialogGate, type DiscardDialogHandle } from './discard-dialog-gate';
import { dirtyTabTargets } from './tab-guard';

function discardContent(dirty: readonly TabDiscardTarget[]): string {
  if (dirty.length === 1) {
    const label = dirty[0]?.label?.trim();
    const scope = label ? `页签「${label}」` : '当前页签';
    return `${scope}有未保存的修改，离开将丢失修改内容，确定放弃吗？`;
  }
  const labels = dirty
    .map((target) => target.label?.trim())
    .filter((label): label is string => Boolean(label));
  const scope = labels.length === dirty.length ? `以下页签：${labels.join('、')}` : `以下 ${dirty.length} 个页签`;
  return `${scope}有未保存的修改，离开将丢失修改内容，确定放弃吗？`;
}

const gate = createDiscardDialogGate((targets, settle): DiscardDialogHandle => {
  const dialogInstance = dialog.warning({
    title: '有未保存的修改',
    content: discardContent(targets),
    positiveText: '放弃修改',
    negativeText: '继续编辑',
    onPositiveClick: () => settle(true),
    onNegativeClick: () => settle(false),
    onClose: () => settle(false),
    onMaskClick: () => settle(false),
  });
  return {
    destroy: () => {
      dialogInstance.destroy();
    },
  };
});

export async function confirmTabDiscard(targets: readonly TabDiscardTarget[]): Promise<boolean> {
  const dirty = dirtyTabTargets(targets);
  if (dirty.length === 0) return true;
  try {
    return await gate.confirm(dirty);
  } catch {
    return false;
  }
}

export function sweepDiscardDialog(): void {
  gate.sweep();
}
