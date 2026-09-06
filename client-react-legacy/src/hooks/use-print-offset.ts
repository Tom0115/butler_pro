import { useEffect, useState } from 'react';

/**
 * 打印偏移校准（毫米，正 = 下/右）：读写 localStorage，同 key 全局共享上次校准值。
 * 送货单 / 退换货凭证打印页共用（纸张 241×140）。
 */
export function usePrintOffset(storageKey: string) {
  const [offsetY, setOffsetY] = useState(0);
  const [offsetX, setOffsetX] = useState(0);

  useEffect(() => {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return;
    try {
      const o = JSON.parse(saved);
      setOffsetY(o.y ?? 0);
      setOffsetX(o.x ?? 0);
    } catch {
      /* 忽略损坏的历史设置 */
    }
  }, [storageKey]);

  const change = (y: number, x: number) => {
    setOffsetY(y);
    setOffsetX(x);
    localStorage.setItem(storageKey, JSON.stringify({ y, x }));
  };

  return {
    offsetY,
    offsetX,
    setOffsetY: (y: number) => change(y, offsetX),
    setOffsetX: (x: number) => change(offsetY, x),
  };
}
