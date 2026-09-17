import { computed, ref, watch, onBeforeUnmount, type Ref } from 'vue';
import type { ActiveCell } from './use-active-cell';
import type { EntryColumn, EntryRow } from './types';

// 激活格提示条：激活带 hint 的列时，在格子下方显示一条只读参考信息（单价格的成本/毛利等）。
// - 文案按行实时重算（hint(row) 在 computed 内读行代理，行值一变提示即刷新——改价警示随输入即时出现）
// - 只读：不接管键盘（回车仍是跳格）、pointer-events 关闭不挡下方交互；失焦/换格即消失
// - 定位与候选下拉同体系：滚动容器内绝对定位，贴底放不下自动上翻；宽度随格（下限 160px），左缘夹在可视区内
export function useEntryHint<Row extends EntryRow>(options: {
  columns: () => EntryColumn[];
  activeCell: Ref<ActiveCell<Row> | null>;
  // 激活格输入框：定位以它所在 td 为锚
  activeInputEl: Ref<HTMLInputElement | null>;
  wrapEl: Ref<HTMLElement | null>;
}) {
  // 文案与警示态一体计算（hint(row) 只调一次）；行值变化经行代理的响应式追踪自动重算
  const hint = computed<{ text: string; warning: boolean } | null>(() => {
    const a = options.activeCell.value;
    if (!a) return null;
    const col = options.columns().find((c) => c.key === a.key);
    const h = col?.hint?.(a.rowObj);
    if (!h) return null;
    return typeof h === 'string' ? { text: h, warning: false } : { text: h.text, warning: !!h.warning };
  });
  const hintText = computed(() => hint.value?.text ?? '');
  const hintWarning = computed(() => hint.value?.warning ?? false);

  const hintStyle = ref<Record<string, string>>({});

  function updateHintPos() {
    const wrap = options.wrapEl.value;
    const td = options.activeInputEl.value?.closest('td');
    if (!wrap || !td) return;
    const tdR = td.getBoundingClientRect();
    const wrapR = wrap.getBoundingClientRect();
    const H = 30;
    const width = Math.max(tdR.width, 160);
    const left = Math.max(
      wrap.scrollLeft,
      Math.min(tdR.left - wrapR.left + wrap.scrollLeft, wrap.scrollLeft + wrap.clientWidth - width - 8),
    );
    const spaceBelow = wrapR.bottom - Math.max(wrapR.top, tdR.bottom);
    const top =
      spaceBelow < H + 8 && tdR.top - wrapR.top > spaceBelow
        ? tdR.top - wrapR.top + wrap.scrollTop - H - 4
        : tdR.bottom - wrapR.top + wrap.scrollTop;
    hintStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${width}px` };
  }

  // 激活格/换格时重定位；可见期间窗口缩放跟随（与候选下拉同款加减监听）
  watch(options.activeCell, () => updateHintPos());
  watch(hintText, (text, old) => {
    if (text && !old) window.addEventListener('resize', updateHintPos);
    if (!text && old) window.removeEventListener('resize', updateHintPos);
  });
  onBeforeUnmount(() => window.removeEventListener('resize', updateHintPos));

  return { hintText, hintWarning, hintStyle };
}
