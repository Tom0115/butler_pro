import { onMounted, ref } from 'vue';

/**
 * 打印偏移校准（毫米，正 = 下/右）：读写 localStorage，同 key 全局共享上次校准值。
 * 送货单 / 退换货凭证打印页共用（纸张 241×140）。
 */
export function usePrintOffset(storageKey: string) {
  const offsetY = ref(0);
  const offsetX = ref(0);

  onMounted(() => {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return;
    try {
      const o = JSON.parse(saved) as { y?: number; x?: number };
      offsetY.value = o.y ?? 0;
      offsetX.value = o.x ?? 0;
    } catch {
      /* 忽略损坏的历史设置 */
    }
  });

  const change = (y: number, x: number) => {
    offsetY.value = y;
    offsetX.value = x;
    localStorage.setItem(storageKey, JSON.stringify({ y, x }));
  };

  return {
    offsetY,
    offsetX,
    setOffsetY: (y: number) => change(y, offsetX.value),
    setOffsetX: (x: number) => change(offsetY.value, x),
  };
}
