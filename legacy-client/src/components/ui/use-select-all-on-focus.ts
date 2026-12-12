import { onBeforeUnmount, watch, type Ref } from 'vue';

// NInput 实例的结构面：select() 是 naive 公开方法；$el 指针事件挂载根。
// inputElRef 未在公开类型声明但实例代理实际可达（setup 返回），$el.querySelector 兜底在
// naive 结构变化时（inputElRef 消失且根下出现多个 input，如 prefix 插槽放了输入控件）可能
// 选错节点——升级 naive 后若全选未生效，先核对此处
export type SelectAllInput = { select: () => void; $el?: HTMLElement };

/**
 * 聚焦全选（地址栏模式，2026-10-06 从 MoneyInput 抽出单源共用）：
 * - focus 事件（跳格/键盘 Tab/程序化 focus()，此时无指针按下）→ 立即全选
 * - 鼠标/触屏点击聚焦 → focus 时先不选（会被随后的 mouseup 塌缩回点击处，"闪一下就没"），
 *   mouseup 时补全选——仅当"按下前不在本框"（区分二次点击定位）且"选区是塌缩态"（保护
 *   拖选范围/双击选词不被覆盖）两个条件同时成立
 * - 全选态内再点击一次 → 浏览器原生塌缩为光标定位（已聚焦不再触发 focus，零代码）
 * 直接打字即覆盖旧值。pointerDown/wasFocused 纯事件配对闭包，不进响应式；指针监听挂
 * input 的 $el（naive 不转发 mousedown fallthrough，覆盖点 padding 聚焦）。inputRef 变化
 * 即重挂（懒挂载场景——弹层内容随开随挂，ref null→实例→null 自动跟随）。已知边界：
 * 按下后拖出输入框外松开收不到 mouseup，本次不全选（罕见，下次聚焦自愈）
 */
export function useSelectAllOnFocus<T extends SelectAllInput>(inputRef: Ref<T | null>) {
  let pointerDown = false;
  let wasFocusedAtMousedown = false;
  let rootEl: HTMLElement | null = null;

  // 原生 input 元素（mouseup 补选要看选区塌缩态，naive 实例无此查询）
  function nativeInput(): HTMLInputElement | null {
    const inst = inputRef.value as unknown as
      | { inputElRef?: HTMLInputElement; $el?: HTMLElement }
      | null;
    if (inst?.inputElRef) return inst.inputElRef;
    return inst?.$el?.querySelector('input') ?? null;
  }

  function handleRootMousedown() {
    pointerDown = true;
    wasFocusedAtMousedown = rootEl?.contains(document.activeElement) ?? false;
  }

  // 消费方把 handleFocus 接到 n-input 的 @focus
  function handleFocus() {
    if (!pointerDown) inputRef.value?.select();
  }

  function handleRootMouseup() {
    if (pointerDown && !wasFocusedAtMousedown) {
      const el = nativeInput();
      if (el && el.selectionStart === el.selectionEnd) el.select();
    }
    pointerDown = false;
  }

  function detach() {
    rootEl?.removeEventListener('mousedown', handleRootMousedown);
    rootEl?.removeEventListener('mouseup', handleRootMouseup);
    rootEl = null;
  }

  watch(inputRef, (inst) => {
    detach();
    rootEl = inst?.$el ?? null;
    rootEl?.addEventListener('mousedown', handleRootMousedown);
    rootEl?.addEventListener('mouseup', handleRootMouseup);
  });
  onBeforeUnmount(detach);

  return { handleFocus, nativeInput };
}
