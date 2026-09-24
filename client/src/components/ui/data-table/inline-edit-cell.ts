import MoneyInput from '@/components/ui/MoneyInput.vue';

/**
 * 行内"双击进入编辑 + 提交"格（Excel 惯例）：展示态纯文本（hover 浅高亮提示可编辑，
 * 见 data-table.css），双击才进入编辑态——单击是浏览/选中语义，无副作用（防误触）。
 * 编辑态 = MoneyInput 聚焦全选（直接打字即覆盖）；Enter/失焦提交、Esc 取消；
 * 值为空或与现值数值相同 = 无改动，静默退出不请求；submit reject 保持编辑态不丢输入
 * （错误提示由 axios 拦截器统一 toast，误改兜底靠调用方 toast 上的撤销按钮）。
 * 行内任意一格 patch 会触发 AG Grid 行刷新，refresh 返回 true 保持 DOM（pitfalls ㉑）。
 */
export interface InlineEditCellShared<TData> {
  /** 展示文本（null/undefined 显示为 emptyText，缺省 —） */
  display: (row: TData) => string | null | undefined;
  /** 编辑初值（原始字符串；空串 = 从空开始，如进货价未设置的首填） */
  initial: (row: TData) => string;
  /** 提交（值已变化且非空才调用）；resolve 退出编辑态，reject 保持编辑 */
  submit: (row: TData, v: string) => Promise<void>;
  /** 失焦钳制下限（canonical 文本），透传 MoneyInput */
  min?: string;
  /** 空值占位文本（如"未设置"） */
  emptyText?: string;
}

export function inlineEditCell<TData>(shared: InlineEditCellShared<TData>) {
  return defineComponent({
    name: 'InlineEditCell',
    props: { params: { type: Object, required: true } },
    data() {
      // 当前 ICellRendererParams（refresh 时整体更新）；props.params 本身不可变，故存 data
      return {
        current: this.params as { data?: unknown } | undefined,
        editing: false,
        saving: false,
        draft: '',
      };
    },
    methods: {
      refresh(newParams: unknown): boolean {
        this.current = newParams as { data?: unknown } | undefined;
        return true;
      },
      row(): TData | undefined {
        return (this.current as { data?: unknown } | undefined)?.data as TData | undefined;
      },
      startEdit() {
        const row = this.row();
        if (!row || this.saving) return;
        this.draft = shared.initial(row);
        this.editing = true;
        nextTick(() => (this.$refs.input as { focus: () => void } | undefined)?.focus());
      },
      cancel() {
        this.editing = false;
      },
      async commit() {
        if (!this.editing || this.saving) return;
        const row = this.row();
        if (!row) return;
        const v = this.draft.trim();
        // 空值或与现值数值相同（"3.5" vs "3.50"）= 无改动，静默退出
        if (v === '' || Number(v) === Number(shared.initial(row))) {
          this.editing = false;
          return;
        }
        this.saving = true;
        try {
          await shared.submit(row, v);
          this.editing = false;
        } catch {
          // 失败保持编辑态，已填内容不丢（错误已由拦截器 toast）
        } finally {
          this.saving = false;
        }
      },
    },
    render() {
      const row = this.row();
      if (!row) return null;
      if (this.editing) {
        // focusout（blur 冒泡版）：点出输入框即提交；Enter 提交 / Esc 取消经 attrs 落根元素
        return h(
          'span',
          {
            style: { display: 'inline-flex', width: '100%' },
            onFocusout: () => void this.commit(),
          },
          [
            h(MoneyInput, {
              ref: 'input',
              modelValue: this.draft,
              'onUpdate:modelValue': (v: string) => (this.draft = v),
              min: shared.min,
              disabled: this.saving,
              size: 'small',
              style: { width: '104px' },
              onKeydown: (e: KeyboardEvent) => {
                if (e.key === 'Enter') void this.commit();
                else if (e.key === 'Escape') this.cancel();
              },
            }),
          ],
        );
      }
      return h(
        'span',
        {
          class: 'inline-edit-cell',
          style: { display: 'inline-flex', width: '100%' },
          onDblclick: () => this.startEdit(),
        },
        h('span', { class: 'tabular-nums' }, shared.display(row) ?? shared.emptyText ?? '—'),
      );
    },
  });
}
