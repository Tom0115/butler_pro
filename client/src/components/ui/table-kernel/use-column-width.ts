import { computed, nextTick, ref, watch, type Ref } from 'vue';
import { useLocalStorage } from '@vueuse/core';
import { cssWidth } from './cell';
import type { KernelColumn } from './types';

// 一次拖拽会话的瞬时状态（不进响应式：拖拽期间直写 DOM，Vue 状态零变动）
interface ResizeDrag<Col> {
  col: Col;
  colEl: HTMLTableColElement;
  handle: HTMLElement;
  startX: number;
  startWidth: number;
  delta: number;
  raf: number;
  // 拖拽开始时各列的像素宽快照（供全定宽场景累加表格总宽）
  widths: Map<string, number>;
}

// 列宽（定义 + 拖拽覆盖 + 持久化）——表格内核件，EntryTable / DisplayTable 共用：
// - 覆盖值（列 key → px）优先于列定义 width，按 persistenceKey 落 localStorage
//   （key = `${storageNamespace}-widths:${persistenceKey}`，未配 persistenceKey 走内存 ref 不落盘）
// - 拖拽 = 表头右缘手柄 + Pointer Events（setPointerCapture，鼠标/触屏统一）；拖拽期间 rAF 合帧直写 <col> 宽度
//   （原生重排，tbody 零 DOM 变动、不进 Vue 状态），松手才提交覆盖值；双击手柄重置，单击不落覆盖值
// - 无弹性列（全部定宽）时表格总宽跟随列宽之和（横向滚动消化），拖拽才不会被浏览器按比例"回弹"；
//   有弹性列时保持 width:100%，增量由弹性列吸收（表格 min-width = 前导固定列宽 + Σ各列宽，弹性列按
//   MIN_COL_WIDTH 下限计——min-width 只引用声明值，禁止引用渲染宽，正反馈固化是坑㊚）
export function useColumnWidth<Col extends KernelColumn>(options: {
  columns: () => Col[];
  persistenceKey: () => string | undefined;
  // 持久化命名空间（皮肤传自己的，如 'butler-entry-table'）——EntryTable 传既有值保证老用户列宽不丢
  storageNamespace: () => string;
  // 前导固定列的像素宽（EntryTable 序号列 56；无前导固定列的皮肤不传，默认 0）
  leadColumnWidth?: () => number;
  tableEl: Ref<HTMLTableElement | null>;
  emit: (change: { key: string; width: number | null }) => void;
}) {
  const { tableEl } = options;
  const MIN_COL_WIDTH = 60;

  // ---------------- 持久化与覆盖层 ----------------

  const volatileWidths = ref<Record<string, number>>({});
  const storedWidths = useLocalStorage<Record<string, number>>(
    () => `${options.storageNamespace()}-widths:${options.persistenceKey() ?? 'volatile'}`,
    {},
    {
      listenToStorageChanges: false,
      serializer: {
        // 读侧净化：只收正数；损坏的存储内容按空处理（NaN/Infinity 非合法 JSON，parse 即抛走 catch）
        read: (raw) => {
          try {
            const parsed: unknown = JSON.parse(raw);
            const out: Record<string, number> = {};
            if (parsed && typeof parsed === 'object') {
              for (const [k, v] of Object.entries(parsed)) if (typeof v === 'number' && v > 0) out[k] = v;
            }
            return out;
          } catch {
            return {};
          }
        },
        write: (value) => JSON.stringify(value),
      },
    },
  );
  // 统一读写入口：配了 persistenceKey 走 localStorage，否则仅内存（volatile 键只读不写）
  const widthOverrides = computed<Record<string, number>>({
    get: () => (options.persistenceKey() ? storedWidths.value : volatileWidths.value),
    set: (next) => {
      if (options.persistenceKey()) storedWidths.value = next;
      else volatileWidths.value = next;
    },
  });

  // ---------------- 宽度解析 ----------------

  // 列实际宽度：拖拽覆盖值 > 列定义（数字按 px，字符串原样）；undefined = 弹性列，均分剩余空间
  function effectiveWidth(col: Col): string | undefined {
    const override = widthOverrides.value[col.key];
    if (override != null) return `${override}px`;
    return cssWidth(col.width);
  }

  // 列定义宽的 px 数值（含拖拽覆盖后的 px）；百分比/未定宽返回 undefined
  function definedPx(col: Col): number | undefined {
    const w = effectiveWidth(col);
    const n = w?.endsWith('px') ? Number.parseFloat(w) : Number.NaN;
    return Number.isFinite(n) ? n : undefined;
  }

  // 列的像素宽：px 定义直接取数；百分比/未定宽从当前渲染尺寸物化
  function pixelWidth(col: Col): number {
    return definedPx(col) ?? colEls.get(col.key)?.getBoundingClientRect().width ?? MIN_COL_WIDTH;
  }

  // 列参与"表格最小宽"计算：定宽列（含拖拽覆盖后的 px）按定义；弹性/百分比列按 MIN_COL_WIDTH 下限。
  // 弹性列的当前渲染宽是 min-width 的产物而非来源，纳入会形成正反馈把撑大的宽度固化
  // （重置缩不回、小增量拖拽不由弹性列吸收而是整表变宽）
  function minColumnWidth(col: Col): number {
    return definedPx(col) ?? MIN_COL_WIDTH;
  }

  // ---------------- <col> 的 DOM 句柄 ----------------

  // 拖拽期间直写宽度（不经 Vue 状态，原生重排零重渲染）
  const colEls = new Map<string, HTMLTableColElement>();
  function setColEl(key: string) {
    return (el: unknown) => {
      if (el) colEls.set(key, el as HTMLTableColElement);
      else colEls.delete(key);
    };
  }

  // ---------------- 表格总宽同步 ----------------

  let drag: ResizeDrag<Col> | null = null;

  // 各列参与"表格最小宽"的像素和。只有拖拽中的列取实时值（此刻覆盖值还没提交），
  // 松手后覆盖值生效、表达式自然一致——其余调用点传空 Map 即全按定义/下限计
  function totalWidth(widths: Map<string, number>): number {
    let sum = options.leadColumnWidth?.() ?? 0;
    for (const c of options.columns()) {
      const live = drag?.col.key === c.key ? widths.get(c.key) : undefined;
      sum += Math.round(live ?? minColumnWidth(c));
    }
    return sum;
  }

  // 同步表格总宽与最小宽：
  // - 无弹性列（全部定宽）：width = 各列之和（横向滚动消化），拖拽才不会被浏览器按比例"回弹"
  // - 有弹性列：width 保持 100%（增量由弹性列吸收），但 min-width 恒等于"各列定义宽之和（弹性列按下限）"——
  //   table-layout:fixed + width:100% 下表格恒等于容器宽，固定列合计超出容器时弹性列被挤到下限、
  //   内容被裁剪且表格自身不超宽出不了滚动条；min-width 撑开表格后容器正常出横向滚动条
  function syncTableWidth(widths: Map<string, number>) {
    const table = tableEl.value;
    if (!table) return;
    const sum = totalWidth(widths);
    table.style.minWidth = `${sum}px`;
    if (options.columns().some((c) => effectiveWidth(c) == null)) {
      table.style.width = '';
      return;
    }
    table.style.width = `${sum}px`;
  }

  // 消费方换列定义（弹性列增减）后重判定总宽的钉住/放开；immediate 兼做挂载首跑：
  // min-width 撑底（固定列合计超出容器时出横向滚动条），全定宽时钉住总宽
  watch(
    options.columns,
    () => void nextTick(() => syncTableWidth(new Map())),
    { immediate: true },
  );

  // ---------------- 拖拽会话 ----------------

  // 指针事件 + setPointerCapture：鼠标/触屏统一，拖出表头仍持续跟踪；pointermove 经 rAF 合帧后直写 <col>
  function onResizeStart(e: PointerEvent, col: Col) {
    if (drag || col.resizable === false || e.button !== 0) return;
    const colEl = colEls.get(col.key);
    const handle = e.currentTarget as HTMLElement | null;
    if (!colEl || !handle) return;
    e.preventDefault();
    const widths = new Map(options.columns().map((c) => [c.key, pixelWidth(c)] as const));
    const startWidth = widths.get(col.key) ?? MIN_COL_WIDTH;
    // 未定宽/百分比列先物化为 px，之后的增量才有确定基准
    colEl.style.width = `${startWidth}px`;
    drag = { col, colEl, handle, startX: e.clientX, startWidth, delta: 0, raf: 0, widths };
    handle.classList.add('is-resizing');
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener('pointermove', onResizeMove);
    handle.addEventListener('pointerup', onResizeEnd);
    handle.addEventListener('pointercancel', onResizeEnd);
  }

  function onResizeMove(e: PointerEvent) {
    const d = drag;
    if (!d) return;
    d.delta = e.clientX - d.startX;
    if (d.raf) return;
    d.raf = requestAnimationFrame(() => {
      d.raf = 0;
      if (drag !== d) return;
      const width = clampWidth(d.col, d.startWidth + d.delta);
      d.colEl.style.width = `${width}px`;
      d.widths.set(d.col.key, width);
      syncTableWidth(d.widths);
    });
  }

  function onResizeEnd() {
    const d = drag;
    if (!d) return;
    drag = null;
    if (d.raf) cancelAnimationFrame(d.raf);
    d.handle.classList.remove('is-resizing');
    d.handle.removeEventListener('pointermove', onResizeMove);
    d.handle.removeEventListener('pointerup', onResizeEnd);
    d.handle.removeEventListener('pointercancel', onResizeEnd);
    // 未真正拖动（如双击前的单击）：不产生覆盖值，物化的内联宽度还原为定义值
    if (Math.abs(d.delta) < 1) {
      d.colEl.style.width = effectiveWidth(d.col) ?? '';
      syncTableWidth(d.widths);
      return;
    }
    commitResize(d, clampWidth(d.col, d.startWidth + d.delta));
  }

  // 提交拖拽结果：写覆盖值（按 persistenceKey 持久化）、同步表格总宽、外抛变更事件
  function commitResize(d: ResizeDrag<Col>, width: number) {
    d.colEl.style.width = `${width}px`;
    d.widths.set(d.col.key, width);
    widthOverrides.value = { ...widthOverrides.value, [d.col.key]: width };
    syncTableWidth(d.widths);
    options.emit({ key: d.col.key, width });
  }

  function clampWidth(col: Col, width: number): number {
    return Math.max(col.minWidth ?? MIN_COL_WIDTH, Math.round(width));
  }

  // 双击手柄：清除覆盖值，回到列定义宽度（弹性列回到均分）
  function resetWidth(col: Col) {
    if (widthOverrides.value[col.key] == null) return;
    const next = { ...widthOverrides.value };
    delete next[col.key];
    widthOverrides.value = next;
    // Vue 对 undefined→undefined 的样式不打补丁，拖拽时直写的内联宽度须手动还原
    const colEl = colEls.get(col.key);
    if (colEl) colEl.style.width = effectiveWidth(col) ?? '';
    // 等 colgroup 按新定义重渲染后再按实际尺寸同步表格总宽（全定宽场景）
    void nextTick(() => syncTableWidth(new Map()));
    options.emit({ key: col.key, width: null });
  }

  return { effectiveWidth, setColEl, onResizeStart, resetWidth };
}
