import { defineComponent, type VNode } from 'vue';
import type { ICellRendererParams } from 'ag-grid-community';

/**
 * 函数式 cellRenderer 的 Vue 适配：`(params) => VNode` → AG Grid Vue 单元格组件。
 * AG Grid Vue 中 cellRenderer 组件接收 `params` prop，与 React 版"函数直接收 params"不同，
 * 业务侧统一经本 helper 包装，保持与 React 版一致的书写心智。
 * 仅用于无内部状态的展示型渲染；有焦点态的常驻编辑控件必须用带 refresh 的组件（见 9.9 ⑰）。
 */
export function cellRendererFn<TData, TValue>(
  render: (params: ICellRendererParams<TData, TValue>) => VNode | null,
) {
  return defineComponent({
    name: 'AgCellRendererFn',
    props: { params: { type: Object, required: true } },
    setup: (p) => () => render(p.params as ICellRendererParams<TData, TValue>),
  });
}
