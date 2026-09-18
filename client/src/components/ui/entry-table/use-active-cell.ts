import { nextTick, ref, shallowRef, toRaw, watch, watchEffect } from 'vue';
import type { EntryColumn, EntryRow } from './types';

// 静态列 = 只展示或插槽列：不可激活、悬停无描边、不参与跳格
export function isStatic(col: EntryColumn): boolean {
  return col.editable === false || !!col.slot;
}

// 激活格：行下标 + 列 key + 激活瞬间的行对象。shallowRef——深层 ref 会把行对象包成新代理，身份比对即失效
export interface ActiveCell<Row extends EntryRow> {
  row: number;
  key: string;
  rowObj: Row;
  // 搜索入口格的快照原值：离开未选中即回填，transient 输入不落行（选中路径经 pickSuggest 换格，快照随旧激活态丢弃）
  restoreValue?: string;
}

// 编辑态状态机（开单表格的枢纽，不依赖其他 composable）：
// - 点击/跳格/编程式激活同一入口 setActive：硬锁定格不接受激活；离开搜索入口格未选中即回填快照
//   （clearActive 与 setActive 换格两条路径都覆盖——无匹配回车走后者）
// - 跳格链按行动态（navColumnsOf）：静态列与该行 lockedWhen 命中的格不参与，绑定行/自定义行链不同
// - 行集合变化后校正：激活行对象已不在原下标（消费方删行/换表）即退出编辑，防止下标错位把值写进别的行
export function useActiveCell<Row extends EntryRow>(options: {
  rows: () => Row[];
  columns: () => EntryColumn[];
  emit: {
    activeCellChange: (cell: { row: number; key: string } | null) => void;
    insertRow: (index: number) => void;
    deleteRow: (index: number) => void;
  };
}) {
  const activeCell = shallowRef<ActiveCell<Row> | null>(null);
  const activeInputEl = ref<HTMLInputElement | null>(null);

  function isActive(row: Row, key: string): boolean {
    const a = activeCell.value;
    return a != null && toRaw(a.rowObj) === toRaw(row) && a.key === key;
  }

  // 行级硬锁定：锁定行上无 suggest 的身份格——不可激活、不进跳格链（值由档案带出，文字颜色与其他格一致，
  // 不可编辑靠交互表达：点击无响应）
  function isLockedCell(row: Row, col: EntryColumn): boolean {
    return !isStatic(col) && !!col.lockedWhen?.(row) && !col.suggest;
  }

  // 搜索入口：锁定行上的 suggest 格——仍可激活，但输入只用于重新搜索，离开未选中即回填原值（快照见 setActive/clearActive）
  function isSearchEntryCell(row: Row, col: EntryColumn): boolean {
    return !isStatic(col) && !!col.lockedWhen?.(row) && !!col.suggest;
  }

  // 某行的可跳格列（顺序即跳格顺序）：静态列与该行被锁定的格不参与——跳格链按行动态（绑定行/自定义行不同）
  function navColumnsOf(row: Row): EntryColumn[] {
    return options.columns().filter((c) => !isStatic(c) && !(c.lockedWhen?.(row) ?? false));
  }

  function setActive(row: number, key: string) {
    const rowObj = options.rows()[row];
    if (!rowObj) return;
    const col = options.columns().find((c) => c.key === key);
    // 硬锁定格不接受激活（跳格链已排除，这里兜住 focusCell 等未校验入口）
    if (!col || isLockedCell(rowObj, col)) return;
    const cur = activeCell.value;
    // 已在该格（同下标、同列、同一行对象）则不动：点击激活格内的文本时保住光标位置，也不触发重渲染与全选；
    // 行对象不同（删行后同下标换了行）则照常切换
    if (cur && cur.row === row && cur.key === key && toRaw(cur.rowObj) === toRaw(rowObj)) return;
    // 离开搜索入口格且未选中：回填快照原值——无匹配回车等路径经 setActive 换格、不经 clearActive
    if (cur && cur.restoreValue != null) (cur.rowObj as EntryRow)[cur.key] = cur.restoreValue;
    activeCell.value = {
      row,
      key,
      rowObj,
      restoreValue: isSearchEntryCell(rowObj, col) ? String(rowObj[key] ?? '') : undefined,
    };
    options.emit.activeCellChange({ row, key });
  }

  function clearActive() {
    const a = activeCell.value;
    if (!a) return;
    // 搜索入口格未选中即离开：回填快照原值（泛型 Row 索引只读，经具体类型写入）
    if (a.restoreValue != null) (a.rowObj as EntryRow)[a.key] = a.restoreValue;
    activeCell.value = null;
    options.emit.activeCellChange(null);
  }

  function activate(row: number, col: EntryColumn) {
    if (isStatic(col)) return;
    setActive(row, col.key);
  }

  // 行集合变化后校正：激活行对象已不在原下标（消费方删行/换表）即退出编辑，防止下标错位把值写进别的行
  watchEffect(() => {
    const a = activeCell.value;
    if (a && toRaw(options.rows()[a.row]) !== toRaw(a.rowObj)) clearActive();
  });

  // 激活后聚焦并全选（单例输入框：同一时刻只有激活格渲染 input，函数 ref 收单例）
  async function focusActive() {
    await nextTick();
    activeInputEl.value?.focus();
    activeInputEl.value?.select();
  }
  // 单例输入框登记（:ref 函数）：只认"当前激活格"的挂载/卸载。跳格时 Vue 按 DOM 序 patch——
  // 向行首方向跳时，新格 input 先挂载（ref(el)）、旧格 input 后卸载（ref(null)），若无条件覆盖，
  // null 会把新格刚登记的引用抹掉，focusActive 拿不到元素 → 跳格后无焦点无全选（?. 静默失败）。
  // 每次激活态变化都先于渲染发生（setActive/clearActive 先改 activeCell），故以属主比对判定归属
  function setActiveInputEl(el: unknown, row: number, key: string) {
    const a = activeCell.value;
    if (!a) {
      activeInputEl.value = null;
      return;
    }
    if (a.row === row && a.key === key) {
      activeInputEl.value = (el as HTMLInputElement | null) ?? null;
    }
  }
  // 激活格切换：聚焦并全选（候选下拉的关闭由 useEntrySuggest 自行 watch activeCell）
  watch(activeCell, () => {
    void focusActive();
  });

  // 下一可编辑格：同行下一列 → 下一行首格 → 末行末格请求在末尾插入一行续写（跳格链按行动态）
  function moveNext(rowIndex: number, key: string) {
    const cols = navColumnsOf(options.rows()[rowIndex] ?? ({} as Row));
    const idx = cols.findIndex((c) => c.key === key);
    const next = cols[idx + 1];
    if (next) {
      setActive(rowIndex, next.key);
      return;
    }
    if (rowIndex + 1 < options.rows().length) {
      // 落点按"下一行"的跳格链取首格（两行的锁定状态可能不同）
      setActive(rowIndex + 1, navColumnsOf(options.rows()[rowIndex + 1])[0]!.key);
      return;
    }
    requestInsert(options.rows().length);
  }

  // 请求在 index 处插入一行；消费方若在事件里同步插入，则把焦点落到新行首个可编辑列（异步插入的场景由消费方自行 focusCell）
  function requestInsert(index: number) {
    const before = options.rows().length;
    options.emit.insertRow(index);
    const key = navColumnsOf(options.rows()[index] ?? ({} as Row))[0]?.key;
    if (key && options.rows().length > before) setActive(index, key);
  }

  function requestDelete(index: number) {
    options.emit.deleteRow(index);
  }

  return {
    activeCell,
    activeInputEl,
    isActive,
    isLockedCell,
    isSearchEntryCell,
    navColumnsOf,
    setActive,
    clearActive,
    activate,
    setActiveInputEl,
    moveNext,
    requestInsert,
    requestDelete,
  };
}
