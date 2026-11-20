import { nextTick, ref, shallowRef, toRaw, watch, watchEffect } from 'vue';
import { MAX_MONEY_TEXT } from '@butler/api-contracts';
import { normalizeMoneyBlurValue } from '@/utils/money-input';
import { writeCell } from './cell';
import type { ProColumn, ProRow } from './types';

// 静态列 = 只展示或插槽列：不可激活、悬停无描边、不参与跳格
export function isStatic(col: ProColumn): boolean {
  return col.editable === false || !!col.slot;
}

// 激活格：行下标 + 列 key + 激活瞬间的行对象。shallowRef——深层 ref 会把行对象包成新代理，身份比对即失效
export interface ActiveCell<Row extends ProRow> {
  row: number;
  key: string;
  rowObj: Row;
  // 搜索入口格的快照原值：离开未选中即回填，transient 输入不落行（选中路径经 pickSuggest 换格，快照随旧激活态丢弃）
  restoreValue?: string;
}

// 编辑态状态机（entry 形态的枢纽，不依赖其他 composable）：
// - 点击/跳格/编程式激活同一入口 setActive：硬锁定格不接受激活；离开搜索入口格未选中即回填快照
//   （clearActive 与 setActive 换格两条路径都覆盖——无匹配回车走后者）
// - 跳格链按行动态（navColumnsOf）：静态列与该行 lockedWhen 命中的格不参与，绑定行/自定义行链不同
// - 行集合变化后校正：激活行对象已不在原下标（消费方删行/换表）即退出编辑，防止下标错位把值写进别的行
export function useActiveCell<Row extends ProRow>(options: {
  rows: () => Row[];
  columns: () => ProColumn[];
  // 固定行文档（fixedRows）传 () => false：末行末格 Enter/Tab 不请求插行（行集合不可变）；
  // 缺省恒真（自由行文档照旧续行）
  canInsertRows?: () => boolean;
  emit: {
    activeCellChange: (cell: { row: number; key: string } | null) => void;
    insertRow: (index: number) => void;
    deleteRow: (index: number) => void;
  };
}) {
  const activeCell = shallowRef<ActiveCell<Row> | null>(null);
  const activeInputEl = ref<HTMLInputElement | null>(null);

  // ---------------- 谓词 ----------------

  // 该格在本行被锁定（非静态列且 lockedWhen 谓词命中）——硬锁与重搜入口两种降级形态的共同前置
  function isLockedOnRow(row: Row, col: ProColumn): boolean {
    return !isStatic(col) && !!col.lockedWhen?.(row);
  }

  // 行级硬锁定：锁定格中无 suggest 的身份格——不可激活、不进跳格链（值由档案带出，文字颜色
  // 与其他格一致，不可编辑靠交互表达：点击无响应）
  function isLockedCell(row: Row, col: ProColumn): boolean {
    return isLockedOnRow(row, col) && !col.suggest;
  }

  // 搜索入口：锁定格中有 suggest 的格（硬锁的对偶降级）——仍可激活，但输入只用于重新搜索，
  // 离开未选中即回填原值（快照见 restoreSnapshot）
  function isSearchEntryCell(row: Row, col: ProColumn): boolean {
    return isLockedOnRow(row, col) && !!col.suggest;
  }

  function isActive(row: Row, key: string): boolean {
    const a = activeCell.value;
    return a != null && toRaw(a.rowObj) === toRaw(row) && a.key === key;
  }

  // 激活格所在行（按行对象身份）：行级锚点底色用——宽表横向扫视不丢行
  function isActiveRow(row: Row): boolean {
    const a = activeCell.value;
    return a != null && toRaw(a.rowObj) === toRaw(row);
  }

  // 某行的可跳格列（顺序即跳格顺序）：静态列与该行被锁定的格不参与——跳格链按行动态
  //（绑定行/自定义行不同）；列来源 = 引擎的可见列（顺序/显隐经 TanStack 状态）
  function navColumnsOf(row: Row): ProColumn[] {
    return options.columns().filter((c) => !isStatic(c) && !(c.lockedWhen?.(row) ?? false));
  }

  // 行读取（越界兜底的唯一收口点，双处共用的 as Row 断言只留这里）：跳格/续行拿不到行时以
  // 空对象代行，lockedWhen 谓词对空对象全假——跳格链退化为"全部可跳"，与空行的语义一致
  function rowAt(rowIndex: number): Row {
    return options.rows()[rowIndex] ?? ({} as Row);
  }

  // ---------------- 激活生命周期 ----------------

  function setActive(row: number, key: string) {
    const rowObj = options.rows()[row];
    if (!rowObj) return;
    // 列不存在不接受激活——columns 传入的是可见列，focusCell 指向被用户隐藏的列会静默无效，
    // 属已知边界（消费方定位前应确保列可见）；硬锁定格同理兜底（跳格链已排除，这里接
    // focusCell 等未校验入口）
    const col = options.columns().find((c) => c.key === key);
    if (!col || isLockedCell(rowObj, col)) return;
    const cur = activeCell.value;
    // 已在该格（同下标、同列、同一行对象）则不动：点击激活格内的文本时保住光标位置，也不触发
    // 重渲染与全选；行对象不同（删行后同下标换了行）则照常切换
    if (cur && cur.row === row && cur.key === key && toRaw(cur.rowObj) === toRaw(rowObj)) return;
    if (cur) {
      commitActive(cur);
      // 离开搜索入口格且未选中：回填快照原值——无匹配回车等路径经 setActive 换格、不经 clearActive
      restoreSnapshot(cur);
    }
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
    commitActive(a);
    restoreSnapshot(a);
    activeCell.value = null;
    options.emit.activeCellChange(null);
  }

  // 搜索入口格未选中即离开：回填快照原值（transient 搜索输入不落行）——setActive 换格与
  // clearActive 两条路径共用
  function restoreSnapshot(a: ActiveCell<Row> | null) {
    if (a && a.restoreValue != null) writeCell(a.rowObj, a.key, a.restoreValue);
  }

  // 退出激活前提交：decimal 列把格内原始输入文本归一为 canonical 金额文本——half-up 补齐
  // 小数位、负零归一、±decimal(12,2) 位宽上限钳制；列声明 min/max 时以语义值域收窄钳制边界
  //（先舍入后钳制）；列声明 minimalDecimal 走最简出口（数量/折扣率语义）。显式删空的离格
  // 落值 = 列声明的 emptyDefault（数量 1/单价 0/折扣率 100——各字段的业务基线）。值有变化才
  // 写回并触发一次 onChange（消费方行联动按归一值重算）；搜索入口格不归一（restoreValue
  // 快照回填优先，它的输入本来就不落行）。规则与 MoneyInput 同源（utils/money-input.ts →
  // @butler/api-contracts）；后端 zod/服务端重算三道墙保持不变
  function commitActive(a: ActiveCell<Row>) {
    if (a.restoreValue != null) return;
    const col = options.columns().find((c) => c.key === a.key);
    if (col?.inputMode !== 'decimal') return;
    const raw = String(a.rowObj[a.key] ?? '');
    const opts = {
      precision: 2,
      // 声明侧以语义值域替换位宽边界（生产声明必窄于位宽）；未声明侧维持 ±decimal(12,2)
      min: col.min != null ? String(col.min) : `-${MAX_MONEY_TEXT}`,
      max: col.max != null ? String(col.max) : MAX_MONEY_TEXT,
      minimalDecimal: col.minimalDecimal === true,
    };
    let next: string | null;
    if (raw === '' || !/\d/.test(raw)) {
      // 无数字（显式清空的空串、'-'/'.' 等放弃输入的中间态）→ 落列声明的 emptyDefault；
      // 未声明的列维持空，漏填由提交 zod 兜底
      if (col.emptyDefault == null) return;
      next = normalizeMoneyBlurValue(col.emptyDefault, opts) ?? col.emptyDefault;
    } else {
      next = normalizeMoneyBlurValue(raw, opts);
    }
    if (next == null || next === raw) return;
    writeCell(a.rowObj, a.key, next);
    col.onChange?.(a.rowObj, a.row);
  }

  function activate(row: number, col: ProColumn) {
    if (isStatic(col)) return;
    setActive(row, col.key);
  }

  // ---------------- 行集合校正 ----------------

  // 行集合变化后校正：激活行对象已不在原下标（消费方删行/换表）即退出编辑，防止下标错位把值写进别的行
  watchEffect(() => {
    const a = activeCell.value;
    if (a && toRaw(options.rows()[a.row]) !== toRaw(a.rowObj)) clearActive();
  });

  // ---------------- 焦点管理 ----------------

  // 激活后聚焦并全选（单例输入框：同一时刻只有激活格渲染 input，函数 ref 收单例）
  async function focusActive() {
    await nextTick();
    const el = activeInputEl.value;
    el?.focus();
    el?.select();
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

  // 激活格切换：聚焦并全选（候选下拉的关闭由 useSuggest 自行 watch activeCell）
  watch(activeCell, () => {
    void focusActive();
  });

  // ---------------- 跳格导航 ----------------

  // 下一可编辑格：同行下一列 → 下一行首格 → 末行末格请求在末尾插入一行续写（跳格链按行动态）。
  // key 不在本行链内时 findIndex 为 -1，cols[idx + 1] = cols[0] 即行首格——搜索入口格（有
  // suggest 的锁定格，可激活但被链排除）正是这种情况，pickSuggest 的回落路径
  //（moveNext(row, a.key)）依赖这一容错等价"回到链首"
  function moveNext(rowIndex: number, key: string) {
    const cols = navColumnsOf(rowAt(rowIndex));
    const idx = cols.findIndex((c) => c.key === key);
    const next = cols[idx + 1];
    if (next) {
      setActive(rowIndex, next.key);
      return;
    }
    if (rowIndex + 1 < options.rows().length) {
      // 落点按"下一行"的跳格链取首格（两行的锁定状态可能不同）；空链守卫（整行全锁的极端
      // 配置，与 movePrev 的行尾守卫对称）——无格可落即无操作，不续行
      const headKey = navColumnsOf(rowAt(rowIndex + 1))[0]?.key;
      if (headKey) setActive(rowIndex + 1, headKey);
      return;
    }
    requestInsert(options.rows().length);
  }

  // 上一可编辑格（Shift+Tab，moveNext 的镜像）：同行上一列 → 上一行末格 → 第 0 行行首无操作。
  // 反向不 wrap 不续行——回退到顶就是顶；key 不在链内（搜索入口格）回落行尾格，
  // 与 moveNext 的 idx=-1 回落行首对称
  function movePrev(rowIndex: number, key: string) {
    const cols = navColumnsOf(rowAt(rowIndex));
    const idx = cols.findIndex((c) => c.key === key);
    const prev = idx >= 0 ? cols[idx - 1] : cols[cols.length - 1];
    if (prev) {
      setActive(rowIndex, prev.key);
      return;
    }
    if (rowIndex > 0) {
      // 落点按"上一行"的跳格链取尾格（两行的锁定状态可能不同）；空链守卫（整行全锁的极端配置）
      const tail = navColumnsOf(rowAt(rowIndex - 1));
      const tailKey = tail[tail.length - 1]?.key;
      if (tailKey) setActive(rowIndex - 1, tailKey);
    }
  }

  // 跨行同列导航（↑/↓）：跳到上/下一行的同列格；目标行该列不可跳（两行锁定状态不同）时，
  // 沿方向找最近一个该列可编辑的行；到边界无操作——方向键是导航不推进录入，不触发续行
  function moveVertical(rowIndex: number, key: string, delta: 1 | -1) {
    const rows = options.rows();
    for (let r = rowIndex + delta; r >= 0 && r < rows.length; r += delta) {
      if (navColumnsOf(rowAt(r)).some((c) => c.key === key)) {
        setActive(r, key);
        return;
      }
    }
  }

  // 同行相邻格（←/→）：链内上一/下一格，行首行尾无操作——方向键是导航（边界即停），
  // 跨行归 ↑↓ 与 Tab 家族；idx=-1（搜索入口格）容错与 moveNext/movePrev 对称
  //（→ 回落行首、← 回落行尾）
  function moveAdjacent(rowIndex: number, key: string, delta: 1 | -1) {
    const cols = navColumnsOf(rowAt(rowIndex));
    const idx = cols.findIndex((c) => c.key === key);
    const target = delta > 0 ? cols[idx + 1] : idx >= 0 ? cols[idx - 1] : cols[cols.length - 1];
    if (target) setActive(rowIndex, target.key);
  }

  // ---------------- 行增删意图 ----------------

  // 请求在 index 处插入一行；消费方若在事件里同步插入，则把焦点落到新行首个可编辑列（异步
  // 插入的场景由消费方自行 focusCell）。固定行文档（canInsertRows 为假）不外抛——moveNext
  // 末行末格的续行请求在此一并拦下（键盘流到末行即边界）
  function requestInsert(index: number) {
    if (options.canInsertRows && !options.canInsertRows()) return;
    const before = options.rows().length;
    options.emit.insertRow(index);
    const key = navColumnsOf(rowAt(index))[0]?.key;
    if (key && options.rows().length > before) setActive(index, key);
  }

  function requestDelete(index: number) {
    options.emit.deleteRow(index);
  }

  return {
    activeCell,
    activeInputEl,
    isActive,
    isActiveRow,
    isLockedCell,
    navColumnsOf,
    setActive,
    clearActive,
    activate,
    setActiveInputEl,
    moveNext,
    movePrev,
    moveVertical,
    moveAdjacent,
    requestInsert,
    requestDelete,
  };
}
