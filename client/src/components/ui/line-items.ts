/* eslint-disable vue/one-component-per-file -- 明细行原子组件（预览/删行/加行）刻意同文件共存 */
import { money } from '@/utils/format';
import { lineAmountText } from '@/utils/money';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { toastWarning } from '@/api/toast';

/**
 * Form 明细行的公共原子（采购开单 / 免单直入 / 采购退货 / 销售退换货共用）：
 * 行金额预览、删行保护、添加行按钮。行结构（字段名/占位文案/宽度）各页不同，留在页面内组装。
 */

/** 行金额预览 = round2(单价 × 数量)，与服务端 lineAmount 同口径；仅展示，以服务端落库为准（money.md） */
export const LineAmountPreview = defineComponent({
  name: 'LineAmountPreview',
  props: {
    unitPrice: { type: String as PropType<string | null | undefined>, default: null },
    qty: { type: String as PropType<string | null | undefined>, default: null },
    width: { type: Number, default: 90 },
  },
  setup(props) {
    return () =>
      h(
        'span',
        {
          style: {
            width: `${props.width}px`,
            display: 'inline-block',
            color: 'var(--bp-text-weak)',
          },
        },
        money(lineAmountText(props.unitPrice ?? '0', props.qty ?? '0')),
      );
  },
});

/** 删行图标：仅剩一行时拦截删除并提示（防把明细删空） */
export const RemoveLineIcon = defineComponent({
  name: 'RemoveLineIcon',
  props: {
    canRemove: { type: Boolean, default: false },
  },
  emits: { remove: [] },
  setup(props, { emit }) {
    return () =>
      h(UiIcon, {
        name: 'minus-circle',
        size: 16,
        style: { color: 'var(--bp-text-weak)', cursor: 'pointer' },
        onClick: () => (props.canRemove ? emit('remove') : toastWarning('至少保留一条明细')),
      });
  },
});

/** "添加商品行"虚线整行按钮 */
export const AddLineButton = defineComponent({
  name: 'AddLineButton',
  emits: { click: [] },
  setup(_, { emit, slots }) {
    return () =>
      h(
        'button',
        {
          type: 'button',
          onClick: () => emit('click'),
          style: {
            width: '100%',
            padding: '7px 0',
            border: '1px dashed var(--bp-line)',
            borderRadius: '6px',
            background: 'transparent',
            cursor: 'pointer',
            color: 'var(--bp-text-muted)',
            fontSize: '13px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '4px',
          },
        },
        [h(UiIcon, { name: 'plus', size: 14 }), slots.default?.() as VNode | VNode[] | undefined],
      );
  },
});
