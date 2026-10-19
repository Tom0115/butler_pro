import { ref, watch, type Ref } from 'vue';
import { sanitizeMoneyInput } from '@/utils/money-input';
import { writeCell, isBaselineValue } from './cell';
import type { ProCellError, ProColumn, ProRow } from './types';

export interface CellEditingDeps<Row extends ProRow> {
  /** 行数据（原位写） */
  data: () => Row[];
  /** 可见列（Ctrl+D 空行判定用） */
  visibleColumns: () => ProColumn[];
  fixedRows: boolean;
  cellErrors: () => ProCellError[] | undefined;
  /** 激活格状态机（useActiveCell 的返回） */
  cell: {
    activeCell: Ref<{ row: number; key: string; rowObj: ProRow } | null>;
    activate: (row: number, col: ProColumn) => void;
    clearActive: () => void;
    moveNext: (row: number, key: string) => void;
    movePrev: (row: number, key: string) => void;
    moveVertical: (row: number, key: string, dir: 1 | -1) => void;
    moveAdjacent: (row: number, key: string, dir: 1 | -1) => void;
  };
  /** 候选层（useSuggest 的返回） */
  suggest: {
    sgOpen: Ref<boolean>;
    onCellInput: (e: Event, row: Row, ri: number, col: ProColumn) => void;
    onCellClick: (row: Row, ri: number, col: ProColumn) => void;
    onSuggestKeydown: (e: KeyboardEvent) => boolean;
    isSuggestEditing: () => boolean;
    closeSuggest: () => void;
  };
  emitCellChange: (info: { row: Row; index: number; key: string; value: unknown }) => void;
  emitCopyRowAbove: (index: number) => void;
}

/**
 * entry 编辑域抽屉：校验标记存活副本、输入净化与写入编排、Ctrl+D 抄行、键盘流、
 * 点击激活、Esc、失焦。显示派生（cellText 等）在 cell-view.ts，状态机在 use-active-cell。
 */
export function useCellEditing<Row extends ProRow>(deps: CellEditingDeps<Row>) {
  const { cell, suggest } = deps;

  // ---------------- 校验失败标记 ----------------
  // 存活标记副本：props 是受控输入（保存失败标一批、成功清空），「输入即消」是交互衍生的
  // 显示衰减——两者不能同置一处（撤下不该让消费方买单），组件内拷贝后自行衰减
  const liveCellErrors = ref<Record<string, string>>({});
  watch(
    () => deps.cellErrors(),
    (list) => {
      const o: Record<string, string> = {};
      for (const e of list ?? []) o[`${e.row}:${e.key}`] = e.message ?? '';
      liveCellErrors.value = o;
    },
    { immediate: true },
  );
  // 行集合长度变化（增/删行）即全清：标记按行下标锚定，增删后下标平移、错位即误导
  watch(
    () => deps.data().length,
    () => {
      liveCellErrors.value = {};
    },
  );

  function cellErrorOf(rowIndex: number, key: string): string | undefined {
    const k = `${rowIndex}:${key}`;
    return k in liveCellErrors.value ? liveCellErrors.value[k] || '' : undefined;
  }

  // ---------------- 输入 / 键盘 / 失焦 ----------------

  // 激活格最近合法值：decimal 列"纯非法字符击键拒绝"的恢复目标；激活时重置、每次接受的输入后更新
  let lastValid = '';
  watch(cell.activeCell, (a) => {
    if (a) lastValid = String(a.rowObj[a.key] ?? '');
  });

  // decimal 列输入期净化：全角数字/千分位逗号/杂字符收敛为打字中间态（规则与 MoneyInput 同源）。
  // 纯非法字符击键（全选后敲字母）拒绝本次输入、恢复最近合法值——"本格只认数字"的标准反馈；
  // 显式删除到空是明确意图不受影响。写行无条件执行（净化结果即写入值——无 v-model 的手写值
  // 通道里，"值未被污染"也必须落行）。返回 false = 本次输入被吞（调用方即止）
  function sanitizeDecimalInput(e: Event, row: Row, col: ProColumn): boolean {
    const el = e.target as HTMLInputElement;
    const s = sanitizeMoneyInput(el.value);
    if (s === '' && el.value !== '') {
      writeCell(row, col.key, lastValid);
      el.value = lastValid;
      return false;
    }
    writeCell(row, col.key, s);
    if (s !== el.value) el.value = s;
    lastValid = s;
    return true;
  }

  // 单元格输入统一入口（编排）：写值（input 无 v-model，写值收口在此——IME 组合中不写不触发，
  // compositionend 后浏览器补发的 input 事件落最终值）→ decimal 净化（吞键即止）→ 撤校验标记
  // → 候选搜索 → onChange 行内联动 + 表级 cell-change
  function onCellInput(e: Event, row: Row, ri: number, col: ProColumn) {
    if ((e as InputEvent).isComposing) return;
    if (col.inputMode === 'decimal') {
      if (!sanitizeDecimalInput(e, row, col)) return;
    } else {
      writeCell(row, col.key, (e.target as HTMLInputElement).value);
    }
    deps.emitCellChange({ row, index: ri, key: col.key, value: row[col.key] });
    // 该格收到有效输入：撤下校验失败标记（吞键拒绝/组合中不撤——值没变标记仍成立）
    delete liveCellErrors.value[`${ri}:${col.key}`];
    suggest.onCellInput(e, row, ri, col);
    col.onChange?.(row, ri);
  }

  // Ctrl+D 复制上一行：仅空行受理——"空" = 所有可见列原值为空**或等于列声明的 emptyDefault
  // 回退基线**（基线相等走 isBaselineValue 数值比较，与基线视同空家族同源——字符串裸比
  // 会被归一形态骗过漏判）。已有任何实际录入/搜索词都拒绝（覆盖是危险操作），第 0 行无
  // 上一行无操作。字段级克隆归消费方（行内非列状态与行唯一键只有消费方知道）
  function requestCopyAbove(rowIndex: number) {
    if (rowIndex <= 0) return;
    const cur = deps.data()[rowIndex];
    if (!cur) return;
    const isEmpty = deps.visibleColumns().every((c) => {
      const v = cur[c.key];
      if (v == null || String(v).trim() === '') return true;
      return isBaselineValue(c, String(v));
    });
    if (!isEmpty) return;
    deps.emitCopyRowAbove(rowIndex);
    // 整行被抄入 = 该行旧标记全部失效，同步撤下（抄入走 Object.assign 不触发单格 input；
    // 抄来的值若仍有问题，下一次保存会重标）
    for (const k of Object.keys(liveCellErrors.value)) {
      if (k.startsWith(`${rowIndex}:`)) delete liveCellErrors.value[k];
    }
  }

  // Enter/Tab 跳格与方向键导航（候选列表开着或搜索在途时先交给候选逻辑处理）。修饰键纪律：
  // Ctrl/Alt/Meta 不劫持（Ctrl+D 例外，须在修饰键守卫前拦截——浏览器默认是收藏书签）；
  // IME 组合态不跳格；Shift 例外（Shift+Tab 反向、←→ 选区判定依赖 Shift 语义）
  function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: ProColumn) {
    if (e.isComposing) return;
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      // 固定行文档禁抄行：把另一商品的数抄进本行是误操作高发路径，拦截且不外抛
      if (!deps.fixedRows) requestCopyAbove(rowIndex);
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (col.suggest && suggest.onSuggestKeydown(e)) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // 搜索流占用（搜索格的层开着/防抖在途）：←→ 归原生光标（用户在编辑搜索词）；
      // openOnActivate 的常驻面板层例外（isSuggestEditing）——←→ 维持跳格
      if (suggest.isSuggestEditing()) return;
      const el = e.target as HTMLInputElement;
      const left = e.key === 'ArrowLeft';
      const hasSel = el.selectionStart !== el.selectionEnd;
      const atEdge = hasSel || el.selectionStart === (left ? 0 : el.value.length);
      if (!atEdge) return;
      e.preventDefault();
      cell.moveAdjacent(rowIndex, col.key, left ? -1 : 1);
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      cell.moveVertical(rowIndex, col.key, e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return;
    e.preventDefault();
    if (e.shiftKey && e.key === 'Tab') cell.movePrev(rowIndex, col.key);
    else cell.moveNext(rowIndex, col.key);
  }

  // 单元格点击统一入口（entry）：激活 + suggest 格的「点击即候选」（非空格立即搜索重开）；
  // 键盘导航不走这里——跳格/↑↓ 落格不弹（移动≠查看）
  function onCellClick(row: Row, ri: number, col: ProColumn) {
    cell.activate(ri, col);
    suggest.onCellClick(row, ri, col);
  }

  // Escape：候选列表开着先关列表，再按一次才离开编辑态
  function onCellKeydownEscape(e: KeyboardEvent) {
    if (e.isComposing || e.key !== 'Escape') return;
    if (suggest.sgOpen.value) {
      suggest.closeSuggest();
      return;
    }
    cell.clearActive();
  }

  // 编辑态输入框失焦（点击表格外）：回归原样。跳格时 activeCell 已切到新格，旧格 blur 不清状态。
  // 切浏览器标签/最小化（relatedTarget 空 + 页面失焦）不是"把焦点移到别处"——保持编辑态
  function onCellBlur(e: FocusEvent, rowIndex: number, col: ProColumn) {
    if (e.relatedTarget === null && !document.hasFocus()) return;
    const a = cell.activeCell.value;
    if (a && a.row === rowIndex && a.key === col.key) cell.clearActive();
  }

  return {
    liveCellErrors,
    cellErrorOf,
    onCellInput,
    onCellKeydown,
    onCellClick,
    onCellKeydownEscape,
    onCellBlur,
    requestCopyAbove,
  };
}
