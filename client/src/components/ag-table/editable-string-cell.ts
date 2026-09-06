import { defineComponent, h } from 'vue';
import MoneyInput from '../money-input/money-input.vue';

/**
 * 行内可编辑金额/数量格（字符串受控 + refresh 契约）。
 * 行内任意一格 patch 都会触发 AG Grid 行刷新；无 refresh 的 renderer 会被销毁重建导致
 * 打字丢焦点（9.9 ⑰ 的 Vue 等价物）——本组件用 Options API methods.refresh 返回 true
 * 保持 DOM，仅更新行参数。采购确认/盘点录入等"受控输入格"一律经本工厂创建。
 */
export interface EditableStringCellShared<TData> {
  /** 从行读当前显示值（返回 undefined/null 显示为空） */
  read: (row: TData) => string | null | undefined;
  /** 键入/归一后写回行 */
  write: (row: TData, v: string) => void;
  min?: string;
  max?: string;
  /** 失焦归一小数位，默认 2 */
  precision?: number;
  /** 输入框宽度 px，默认 110 */
  width?: number;
}

export function editableStringCell<TData>(shared: EditableStringCellShared<TData>) {
  return defineComponent({
    name: 'EditableStringCell',
    props: { params: { type: Object, required: true } },
    data() {
      // 当前 ICellRendererParams（refresh 时整体更新）；props.params 本身不可变，故存 data
      return { current: this.params as { data?: unknown } | undefined };
    },
    methods: {
      refresh(newParams: unknown): boolean {
        this.current = newParams as { data?: unknown } | undefined;
        return true;
      },
      onChange(v: string) {
        const row = (this.current as { data?: unknown } | undefined)?.data as TData | undefined;
        if (row) shared.write(row, v);
      },
    },
    render() {
      const row = (this.current as { data?: unknown } | undefined)?.data as TData | undefined;
      if (!row) return null;
      return h('span', { style: { display: 'inline-flex', width: '100%' } }, [
        h(MoneyInput, {
          modelValue: shared.read(row) ?? '',
          'onUpdate:modelValue': (v: string) => this.onChange(v),
          min: shared.min,
          max: shared.max,
          precision: shared.precision ?? 2,
          style: { width: `${shared.width ?? 110}px` },
        }),
      ]);
    },
  });
}
