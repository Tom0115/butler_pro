import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  HTMLAttributes,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from 'react';
import type { ColumnType } from 'antd/es/table';

/** FillTable 专用列定义：在 antd ColumnType 上补充拖拽调宽的边界字段 */
export interface FillColumn<T extends object = Record<string, unknown>> extends ColumnType<T> {
  /** 拖拽调宽下限（px，默认 60），防止列被过度压缩 */
  minWidth?: number;
  /** 拖拽调宽上限（px，默认 800），防止列被过度拉伸 */
  maxWidth?: number;
}

const DEFAULT_MIN_WIDTH = 60;
const DEFAULT_MAX_WIDTH = 800;

/** localStorage key 前缀：列宽属浏览器本地 UI 偏好，不进服务端 */
const STORAGE_PREFIX = 'bp.colWidths.v1';

function loadWidths(tableKey: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}.${tableKey}`);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function saveWidths(tableKey: string, widths: Record<string, number>): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}.${tableKey}`, JSON.stringify(widths));
  } catch {
    // 隐私模式等 localStorage 写入失败时静默降级为会话内生效
  }
}

/** 列标识：优先 key，其次 dataIndex，均无则按位置（位置 key 仅会话内生效） */
function columnKeyOf<T extends object>(col: FillColumn<T>, index: number): string {
  if (col.key != null) return String(col.key);
  const d = col.dataIndex;
  if (Array.isArray(d)) return d.join('.');
  if (d != null) return String(d);
  return `__col_${index}`;
}

/** onHeaderCell 注入给表头单元格的拖拽上下文（经 th props 传入 ResizableHeaderCell；闭包已绑定列，无需重复传 key） */
interface ResizeContext {
  key: string;
  minWidth: number;
  maxWidth: number;
  /** 按下时回调：startWidth = 该列当前渲染宽度；rowWidths = 表头整行各列宽度（用于一次快照全列显式化） */
  onStart: (startWidth: number, rowWidths: number[] | null) => void;
  onDrag: (width: number) => void;
  onEnd: (width: number) => void;
}

type HeaderCellProps = ThHTMLAttributes<HTMLTableCellElement> & { __resize?: ResizeContext };

/**
 * 拖拽期间临时挂到所有列的 shouldCellUpdate：记录未变则跳过 render() 重算。
 * 拖拽帧只改列宽、不改行数据，但 rc-table 的 measure 行 ResizeObserver 会在列宽变化后
 * 反向 setState 再触发一次整表渲染——每个拖拽帧至少两次全表 render，表体里按钮/标签等
 * 组件树全部重算即是拖拽掉帧的来源。挂上它后表体重渲染退化为廉价的浅比较跳过；
 * 拖拽结束自动摘除（恢复默认深比较路径），期间外部状态变化导致的视觉冻结也会自愈。
 */
const skipUnchangedRecordCellUpdate = (record: unknown, prevRecord: unknown): boolean =>
  record !== prevRecord;

/**
 * 表头单元格包装：在 th 右缘渲染拖拽手柄。
 * - Pointer Events 统一鼠标/触摸（handle 上 touch-action:none 防触摸拖动时滚动页面）；
 * - 拖拽中显示蓝色分隔线 + 当前宽度数值气泡（气泡经 portal 挂到 body：ellipsis 列的 th
 *   有 overflow:hidden，渲染在 th 内会被相邻列"裁掉"）；
 * - 指针移动经 requestAnimationFrame 合帧后再提交（高轮询率输入下事件可一帧多次，
 *   渲染收敛到每帧一次），松手时取消挂起的帧、立即落地最终宽度；
 * - setPointerCapture 把后续 move/up 锚定在手柄上，避免拖拽结束的 click 落到 th 触发排序；
 *   未移动的点击（lastMoved=false）放行冒泡，等价于点击表头本身（排序/筛选不受影响）。
 */
export function ResizableHeaderCell(props: HeaderCellProps) {
  const { __resize, ...rest } = props;
  const thRef = useRef<HTMLTableCellElement | null>(null);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const lastWidthRef = useRef(0);
  const movedRef = useRef(false);
  /** 本帧待提交的宽度；rAF 回调消费后清空 */
  const pendingRef = useRef<number | null>(null);
  const rafRef = useRef(0);
  /** 气泡内容与视口坐标（left 随宽度增量平移，top 取拖拽按下时手柄顶部） */
  const [tip, setTip] = useState<{ width: number; left: number; top: number } | null>(null);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  const clamp = (w: number) =>
    Math.min(Math.max(w, __resize?.minWidth ?? DEFAULT_MIN_WIDTH), __resize?.maxWidth ?? DEFAULT_MAX_WIDTH);

  const applyWidth = (width: number) => {
    lastWidthRef.current = width;
    setTip((prev) => (prev ? { width, left: prev.left + (width - prev.width), top: prev.top } : prev));
    __resize?.onDrag(width);
  };

  const flushPending = () => {
    rafRef.current = 0;
    const width = pendingRef.current;
    if (width == null) return;
    pendingRef.current = null;
    applyWidth(width);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (!__resize || !thRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const th = thRef.current;
    const startWidth = th.offsetWidth;
    const startX = e.clientX;
    const handleRect = e.currentTarget.getBoundingClientRect();
    const row = th.parentElement;
    // fixHeader 模式 rc-table 会在表头末尾追加一个滚动条补偿 th（无 data-resizable），须剔除后再按列对位
    const rowWidths = row
      ? Array.from(row.children)
          .filter((c) => (c as HTMLElement).dataset.resizable === 'true')
          .map((c) => (c as HTMLElement).offsetWidth)
      : null;
    dragRef.current = { startX, startWidth };
    lastWidthRef.current = startWidth;
    movedRef.current = false;
    setTip({ width: startWidth, left: handleRect.left + handleRect.width / 2, top: handleRect.top + 4 });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 个别环境对合成手势拒绝 capture，忽略即可，拖拽仍可用
    }
    __resize.onStart(startWidth, rowWidths);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (!__resize || !dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    if (Math.abs(dx) > 2) movedRef.current = true;
    pendingRef.current = clamp(dragRef.current.startWidth + dx);
    if (!rafRef.current) rafRef.current = requestAnimationFrame(flushPending);
  };

  const finishDrag = () => {
    if (!__resize || !dragRef.current) return;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const width = pendingRef.current ?? lastWidthRef.current;
    pendingRef.current = null;
    dragRef.current = null;
    setTip(null);
    __resize.onEnd(width);
  };

  const onClick = (e: ReactMouseEvent<HTMLSpanElement>) => {
    // 拖拽结束产生的 click 不落到 th（否则触发排序）；纯点击手柄则放行为普通表头点击
    if (movedRef.current) {
      e.stopPropagation();
      e.preventDefault();
      movedRef.current = false;
    }
  };

  return (
    <th
      {...rest}
      ref={thRef}
      data-resizable={__resize ? 'true' : undefined}
      className={tip ? `${rest.className ?? ''} col-resizing` : rest.className}
    >
      {rest.children}
      {__resize && (
        <span
          className={tip ? 'col-resize-handle dragging' : 'col-resize-handle'}
          role="separator"
          aria-orientation="vertical"
          title="拖动调整列宽"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onClick={onClick}
        />
      )}
      {tip &&
        __resize &&
        createPortal(
          <span className="col-resize-tip" style={{ left: tip.left, top: tip.top }}>
            {tip.width}px
          </span>,
          document.body,
        )}
    </th>
  );
}

/**
 * 列宽拖拽 hook：
 * - 首次拖拽按下时把表头整行各列的当前渲染宽度快照为显式宽度（session），
 *   此后所有列显式可控，拖拽改变总量 → 表格总宽（scrollX）随动；
 * - 用户拖过的列写入 overrides 并持久化到 localStorage（按 tableKey 隔离），
 *   刷新/重进后仍生效；未拖过的列不持久化，避免把测量宽度固化到其他屏幕尺寸；
 * - scrollX = 各列显式宽度之和（表格元素自带 minWidth:100%，拖窄后自动收回容器宽度，
 *   不产生多余空白），未发生任何调宽时返回 undefined 保持原 scroll.x。
 */
export function useResizableColumns<T extends object>({
  tableKey,
  columns,
  baseX,
}: {
  tableKey: string;
  columns: FillColumn<T>[];
  baseX?: number;
}): { columns: FillColumn<T>[]; scrollX?: number } {
  const [overrides, setOverrides] = useState<Record<string, number>>(() => loadWidths(tableKey));
  const [session, setSession] = useState<number[] | null>(null);
  const [dragging, setDragging] = useState<{ key: string; width: number } | null>(null);

  return useMemo(() => {
    const merged = columns.map((col, index): FillColumn<T> => {
      const key = columnKeyOf(col, index);
      const width = dragging?.key === key ? dragging.width : overrides[key] ?? session?.[index];
      // 拖拽进行中的渲染性能护栏（见 skipUnchangedRecordCellUpdate）；页面自带 shouldCellUpdate 时尊重原值
      const base: FillColumn<T> =
        dragging && col.shouldCellUpdate == null ? { ...col, shouldCellUpdate: skipUnchangedRecordCellUpdate } : col;
      const resolved: FillColumn<T> = width != null && width !== col.width ? { ...base, width } : base;
      // 与 rc-table 契约一致：onHeaderCell 收到列定义本身，返回值作为 th 的 props 展开；
      // __resize 经此通道把拖拽上下文带给我们注入的 ResizableHeaderCell。
      // antd 与 @rc-component/table 的 ColumnType 在 title 等属性上类型不兼容，这里按结构签名收窄转发。
      const onHeaderCell = (data: unknown, index?: number) =>
        ({
          ...(typeof col.onHeaderCell === 'function'
            ? (col.onHeaderCell as (d: unknown, i?: number) => HeaderCellProps)(data, index)
            : null),
          __resize: {
            key,
            minWidth: col.minWidth ?? DEFAULT_MIN_WIDTH,
            maxWidth: col.maxWidth ?? DEFAULT_MAX_WIDTH,
            onStart: (startWidth: number, rowWidths: number[] | null) => {
              if (rowWidths && rowWidths.length === columns.length) setSession(rowWidths);
              setDragging({ key, width: startWidth });
            },
            onDrag: (w: number) => setDragging({ key, width: w }),
            onEnd: (w: number) => {
              setDragging(null);
              setOverrides((prev) => {
                if (prev[key] === w) return prev;
                const next = { ...prev, [key]: w };
                saveWidths(tableKey, next);
                return next;
              });
            },
          } satisfies ResizeContext,
        }) as HTMLAttributes<HTMLElement> & TdHTMLAttributes<HTMLElement>;
      return { ...resolved, onHeaderCell };
    });

    const interactive = session != null || Object.keys(overrides).length > 0;
    let sum = 0;
    for (const c of merged) {
      if (typeof c.width === 'number') sum += c.width;
    }
    const scrollX = interactive && sum > 0 ? sum : baseX;

    return { columns: merged, scrollX };
  }, [columns, overrides, session, dragging, tableKey, baseX]);
}
