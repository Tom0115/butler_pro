import { NInput } from 'naive-ui';
import { h } from 'vue';
import { dialog, toastError } from '@/api/toast';

export interface ConfirmWithReasonOptions {
  /** 弹窗标题（如 作废销售单 / 作废退货单） */
  title: string;
  /** 警示文案（渲染在理由输入框上方，如"作废后整单回滚库存，不可恢复"） */
  content?: string;
  /** 原因输入框占位文案 */
  placeholder: string;
  /** 确认按钮文案（默认"确认"） */
  okText?: string;
  /** 取消按钮文案（默认"返回"） */
  cancelText?: string;
  /** 原因是否必填（默认 true）；可选模式（2026-10-10 作废理由定稿：可填可不填）空值直接放行 */
  required?: boolean;
  /** 原因必填提示（仅 required 生效） */
  emptyMessage?: string;
  rows?: number;
  maxLength?: number;
  /**
   * 原因校验通过后执行（收到 trim 后的原因，可选模式可能为空串）。
   * 返回 Promise 且在业务成功后 resolve，弹窗才关闭；reject 保持弹窗打开。
   */
  onConfirm: (reason: string) => Promise<unknown>;
}

/**
 * 作废/取消单据的统一确认弹窗：警示文案 + 理由输入框（required 控制必填/可选，
 * 2026-10-10 作废理由恢复为可填可不填），确认按钮转圈直至 onConfirm 的 Promise 结束。
 * 作废类交互的唯一实现。基于 discrete dialog 实现，组件内外均可直接调用。
 */
export function confirmWithReason({
  title,
  content,
  placeholder,
  okText = '确认',
  cancelText = '返回',
  required = true,
  emptyMessage = '请填写原因',
  rows = 3,
  maxLength = 200,
  onConfirm,
}: ConfirmWithReasonOptions) {
  const reason = ref('');
  const d = dialog.create({
    title,
    content: () =>
      h('div', { class: 'flex flex-col gap-3' }, [
        ...(content ? [h('div', { class: 'text-sm leading-relaxed' }, content)] : []),
        h(NInput, {
          type: 'textarea',
          placeholder,
          maxlength: maxLength,
          rows,
          value: reason.value,
          'onUpdate:value': (v: string) => {
            reason.value = v;
          },
          onFocusin: (e: FocusEvent) => e.stopPropagation(),
        }),
      ]),
    positiveText: okText,
    negativeText: cancelText,
    onPositiveClick: () => {
      const value = reason.value.trim();
      if (required && !value) {
        toastError(emptyMessage);
        return false;
      }
      d.loading = true;
      void Promise.resolve(onConfirm(value)).then(
        () => {
          d.destroy();
        },
        () => {
          d.loading = false; // 业务失败保持打开（错误 toast 已由拦截器统一弹出）
        },
      );
      return false; // 关闭与否由上方 Promise 决定
    },
  });
  return d;
}
