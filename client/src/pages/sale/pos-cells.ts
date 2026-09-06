import { defineComponent, h } from 'vue';
import { NAutoComplete, NButton, NInputNumber } from 'naive-ui';
import type { ICellRendererParams } from 'ag-grid-community';
import MoneyInput from '../../components/money-input/money-input.vue';
import AppIcon from '../../components/app-icon/app-icon.vue';
import { money } from '../../utils/format';
import type { PosLine } from './use-sale-lines';

/**
 * POS 行内编辑单元格（3.3 键盘流的 DOM 保持件）。
 * 行内任意一格 patch 都会触发 AG Grid 行刷新；无 refresh 的 renderer 会被销毁重建导致
 * 打字丢焦点（9.9 ⑰ 的 Vue 等价物）——两个单元格组件都用 Options API methods.refresh
 * 返回 true 保持 DOM。
 *
 * PosNumberCell 打字期间冻结受控值（frozenValue）：受控组件在 value 变化时可能把输入框
 * 文本重灌为外部回流值——而打字期间经 patch → AG Grid 刷新回流的 value 必然滞后一拍。
 * 冻结后 value 在整个聚焦会话内恒定，文本完全由键入驱动；失焦再交还 store 的 canonical 文本。
 * （与 React 版 PosNumberCell 同构，仅把类组件改为 Options API + data/methods。）
 */

/** 经 cellRendererParams 注入列级行为的参数 */
export interface PosCellShared {
  productOptions: Array<{ value: number; label: string }>;
  onProductSearch: (text: string) => void;
  patch: (key: number, part: Partial<PosLine>) => void;
  pickProduct: (key: number, productId: number) => void;
}

/** 数值格（数量/单价/折扣率）专用参数 */
export interface PosNumberCellShared extends Partial<PosCellShared> {
  read: (row: PosLine) => string | number | null;
  write: (row: PosLine, v: string | number | null) => void;
  /** false/缺省 = 数量模式（NInputNumber，number 值，折扣率用）；true = 字符串模式（MoneyInput，金额/数量用） */
  stringMode?: boolean;
  min?: string | number;
  max?: string | number;
  /** 数量列传 qtyRefs：mount 时注册 focus 句柄（选中商品后焦点跳数量） */
  qtyRefs?: Map<number, { focus: () => void }>;
}

type PosCellParams = ICellRendererParams<PosLine> & {
  colDef: { cellRendererParams?: Partial<PosCellShared> };
};

const UNSET = Symbol('unset'); // frozenValue 哨兵：undefined 是空值输入格的合法冻结值

function sharedOf(p: PosCellParams): Partial<PosCellShared> {
  return p.colDef.cellRendererParams ?? {};
}

/** 数值输入格（数量/单价/折扣率）。聚焦期间冻结受控值，失焦交还 store 文本。 */
export const PosNumberCell = defineComponent({
  name: 'PosNumberCell',
  props: { params: { type: Object, required: true } },
  data() {
    return {
      current: this.params as PosCellParams,
      frozenValue: UNSET as string | number | null | typeof UNSET,
    };
  },
  computed: {
    shared(): PosNumberCellShared {
      return sharedOf(this.current) as PosNumberCellShared;
    },
  },
  mounted() {
    const key = this.current.data?.key;
    if (key != null) {
      (this.shared.qtyRefs as Map<number, { focus: () => void }> | undefined)?.set(key, {
        focus: () => this.focusInput(),
      });
    }
  },
  unmounted() {
    const key = this.current.data?.key;
    if (key != null) {
      (this.shared.qtyRefs as Map<number, { focus: () => void }> | undefined)?.delete(key);
    }
  },
  methods: {
    focusInput() {
      const input = this.$refs.numRef as { focus: () => void } | null | undefined;
      input?.focus();
    },
    refresh(newParams: unknown): boolean {
      this.current = newParams as PosCellParams;
      // 聚焦中不打断打字（value 已冻结）；非聚焦才跟随 store 重渲染（其他格改动也要回显）
      const wrap = this.$refs.wrapRef as HTMLElement | undefined;
      if (wrap?.contains(document.activeElement)) return true;
      this.frozenValue = UNSET;
      return true;
    },
    handleFocus() {
      if (this.frozenValue === UNSET && this.current.data) {
        this.frozenValue = this.shared.read(this.current.data);
      }
    },
    handleChange(v: string | number | null) {
      const row = this.current.data;
      if (row) this.shared.write(row, v);
    },
    handleBlur() {
      if (this.frozenValue === UNSET) return;
      this.frozenValue = UNSET;
    },
  },
  render() {
    const row = this.current.data;
    if (!row) return null;
    const { read, stringMode, min, max } = this.shared;
    const value: string | number | null =
      this.frozenValue === UNSET ? (read(row) ?? null) : (this.frozenValue as string | number | null);
    return h(
      'span',
      { ref: 'wrapRef', style: { display: 'inline-flex', width: '100%' } },
      [
        stringMode
          ? h(MoneyInput, {
              ref: 'numRef',
              modelValue: (value as string | null) ?? '',
              'onUpdate:modelValue': (v: string) => this.handleChange(v),
              min: typeof min === 'string' ? min : undefined,
              max: typeof max === 'string' ? max : undefined,
              precision: 2,
              style: { width: '100%' },
              onFocus: this.handleFocus,
              onBlur: this.handleBlur,
            })
          : h(NInputNumber, {
              ref: 'numRef',
              value: typeof value === 'number' ? value : null,
              'onUpdate:value': (v: number | null) => this.handleChange(v),
              min: typeof min === 'number' ? min : undefined,
              max: typeof max === 'number' ? max : undefined,
              precision: 2,
              style: { width: '100%' },
              onFocus: this.handleFocus,
              onBlur: this.handleBlur,
            }),
      ],
    );
  },
});

/**
 * 商品搜索格（NAutoComplete + 异步候选）。
 * 输入态跟随 store（选中行显示"编码 名称"），refresh 后原地 reconcile 不丢焦点不丢已输文本；
 * 回车选中首条兜底沿用 9.9 ⑭：无 pending 高亮项（naive 下拉未高亮任何候选）时显式选首条。
 */
export const PosProductCell = defineComponent({
  name: 'PosProductCell',
  props: { params: { type: Object, required: true } },
  data() {
    return { current: this.params as PosCellParams };
  },
  computed: {
    shared(): PosCellShared {
      return sharedOf(this.current) as PosCellShared;
    },
  },
  methods: {
    refresh(newParams: unknown): boolean {
      this.current = newParams as PosCellParams;
      return true;
    },
    handleKeydown(e: KeyboardEvent) {
      // 回车选中首条（3.3 键盘流）：异步选项到达后下拉未高亮任何候选时，
      // 原生 Enter 落空——此时显式选首条兜底；已有高亮项时交给原生路径，不双重触发
      if (e.key !== 'Enter') return;
      const { productOptions, pickProduct } = this.shared;
      const row = this.current.data;
      if (!row || productOptions.length === 0) return;
      const pending = document.querySelector(
        '.n-auto-complete-option--pending, .n-base-select-option--pending',
      );
      if (pending) return;
      e.preventDefault();
      pickProduct(row.key, productOptions[0].value);
    },
    handleInput(v: string) {
      const row = this.current.data;
      if (!row) return;
      const { onProductSearch, patch } = this.shared;
      onProductSearch(v);
      if (row.productId != null) patch(row.key, { productId: undefined });
    },
    handleSelect(v: string) {
      const row = this.current.data;
      if (row) this.shared.pickProduct(row.key, Number(v));
    },
  },
  render() {
    const row = this.current.data;
    if (!row) return null;
    const { productOptions } = this.shared;
    return h(
      'div',
      { onKeydown: this.handleKeydown },
      [
        h(NAutoComplete, {
          style: { width: '100%' },
          value: row.productId != null ? `${row.code} ${row.name}` : '',
          // naive AutoComplete 的 value 为字符串域，数字 id 经 String 映射
          options: productOptions.map((o) => ({ value: String(o.value), label: o.label })),
          filter: () => true,
          'onUpdate:value': this.handleInput,
          onSelect: this.handleSelect,
          onFocus: () => this.shared.onProductSearch(''),
        }),
      ],
    );
  },
});

/** 销售模块公共：删除行按钮格 */
export function renderDeleteButton(onClick: (key: number) => void) {
  return (p: ICellRendererParams<PosLine>) =>
    h(
      NButton,
      {
        text: true,
        size: 'small',
        type: 'error',
        onClick: () => p.data && onClick(p.data.key),
      },
      () => h(AppIcon, { name: 'trash', size: 14 }),
    );
}

/** 金额列右侧对齐粗体展示格 */
export function renderBoldMoney(p: ICellRendererParams<PosLine, string>) {
  return h('span', { style: { fontWeight: 600 } }, money(p.value));
}
