import { computed, onBeforeUnmount, onMounted, type ComputedRef, type Ref } from 'vue';
import type { ProColumn } from './types';

/**
 * 固定列 sticky 偏移 + 两侧滚动阴影：偏移读引擎 sizing atom（渲染期响应），边界态由
 * scroll 事件、拖宽落定的同帧钩子、容器/表格双 ResizeObserver 三路合围重算。
 */
export function useStickyShadow(options: {
  columns: ComputedRef<ProColumn[]>;
  engine: {
    pinOf: (key: string) => 'start' | 'end' | false;
    relayout: () => void;
  };
  table: {
    getColumn: (key: string) =>
      | { getStart: (side: 'start') => number; getAfter: (side: 'end') => number }
      | undefined;
  };
  rootEl: Ref<HTMLElement | null>;
  wrapEl: Ref<HTMLDivElement | null>;
  tableEl: Ref<HTMLTableElement | null>;
  leadStickyCss: ComputedRef<string>;
  showIdxCol: boolean;
}) {
  const { columns, engine, table, rootEl, wrapEl, tableEl, leadStickyCss } = options;

  // 数据列固定偏移：start = 前导列宽 + 区内前缀宽（column.getStart 读 sizing atom，渲染期响应）；
  // end = 区内后缀宽（getAfter）
  function stickyStyle(col: ProColumn): Record<string, string> | undefined {
    const pos = engine.pinOf(col.key);
    if (pos === 'start') {
      const offset = table.getColumn(col.key)?.getStart('start') ?? 0;
      return { left: `calc(${leadStickyCss.value} + ${Math.round(offset)}px)` };
    }
    if (pos === 'end') {
      const after = table.getColumn(col.key)?.getAfter('end') ?? 0;
      return { right: `${Math.round(after)}px` };
    }
    return undefined;
  }

  // 固定区边缘（滚动阴影挂边）：start 区最后一列 / end 区第一列
  function isPinEdge(col: ProColumn, side: 'start' | 'end'): boolean {
    const list = columns.value;
    const i = list.findIndex((c) => c.key === col.key);
    if (i < 0) return false;
    if (side === 'start') {
      return engine.pinOf(col.key) === 'start' && engine.pinOf(list[i + 1]?.key ?? '') !== 'start';
    }
    return engine.pinOf(col.key) === 'end' && engine.pinOf(list[i - 1]?.key ?? '') !== 'end';
  }

  // 左固定区是一个整体：前导列（checkbox+序号）+ 左固定数据列。无左固定数据列时，边缘
  // （滚动阴影）兜底到最右前导列——序号列优先、无序号列再 checkbox 列（AG Grid 的
  // selection/序号列本就是一等固定列，同吃阴影反馈；此前漏挂导致商品列表这类无左固定
  // 数据列的页面滚动时序号列下内容穿过零反馈）
  const hasPinStartData = computed(() => columns.value.some((c) => engine.pinOf(c.key) === 'start'));
  const idxIsPinStartEdge = computed(() => !hasPinStartData.value && options.showIdxCol);
  const selIsPinStartEdge = computed(() => !hasPinStartData.value && !options.showIdxCol);

  // 左阴影 = scrollLeft > 0（左固定列在遮内容）；右阴影 = 未滚到最右（右固定列之下还压着
  // 内容——初始未滚动时就该亮，滚到最右端才熄灭）。重算通道三路合围：scroll 事件、
  // use-column-resize 每次总宽落定的同步钩子（onLayoutChange，拖拽逐帧同帧）、下方 RO
  function onWrapScroll() {
    const el = wrapEl.value;
    if (!el || !rootEl.value) return;
    const atStart = el.scrollLeft <= 0;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    rootEl.value.classList.toggle('is-scroll-start', !atStart);
    rootEl.value.classList.toggle('is-scroll-end', atEnd);
  }

  // 容器与表元素双观察：容器变（窗口/布局变化）→ 总宽不变式重收敛（吸收列取舍随容器宽翻
  // 转，relayout 内含 onLayoutChange）；表元素变（宽度提交后总宽变化而容器尺寸不变——
  // "已溢出→更溢出"场景 wrap 不变尺寸）→ 边界态经 relayout 钩子重算。写入幂等，观察自收敛
  let wrapObserver: ResizeObserver | null = null;
  onMounted(() => {
    onWrapScroll();
    if (!('ResizeObserver' in window) || !wrapEl.value) return;
    wrapObserver = new ResizeObserver(() => engine.relayout());
    wrapObserver.observe(wrapEl.value);
    if (tableEl.value) wrapObserver.observe(tableEl.value);
  });
  onBeforeUnmount(() => {
    wrapObserver?.disconnect();
    wrapObserver = null;
  });

  return {
    stickyStyle,
    isPinEdge,
    idxIsPinStartEdge,
    selIsPinStartEdge,
    onWrapScroll,
  };
}
