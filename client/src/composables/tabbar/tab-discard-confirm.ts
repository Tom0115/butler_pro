import { dialog } from '@/api/toast';
import { dirtyTabTargets, type TabDiscardTarget } from './tab-guard';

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

export async function confirmTabDiscard(targets: readonly TabDiscardTarget[]): Promise<boolean> {
  const dirty = dirtyTabTargets(targets);
  if (dirty.length === 0) return true;
  return await new Promise<boolean>((resolve) => {
    dialog.warning({
      title: '有未保存的修改',
      content: discardContent(dirty),
      positiveText: '放弃修改',
      negativeText: '继续编辑',
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false),
      onMaskClick: () => resolve(false),
    });
  });
}
