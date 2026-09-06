import { h, ref } from 'vue';
import { NInput } from 'naive-ui';
import { dialog, toastError } from '../api/toast';

export interface ConfirmWithReasonOptions {
  /** 弹窗标题（如 作废销售单 / 取消采购单） */
  title: string;
  /** 原因输入框占位文案 */
  placeholder: string;
  /** 确认按钮文案（默认"确认"） */
  okText?: string;
  /** 取消按钮文案（默认"返回"） */
  cancelText?: string;
  /** 原因必填提示 */
  emptyMessage?: string;
  rows?: number;
  maxLength?: number;
  /**
   * 原因校验通过后执行（收到 trim 后的原因）。
   * 返回 Promise 且在业务成功后 resolve，弹窗才关闭；reject 保持弹窗打开。
   */
  onConfirm: (reason: string) => Promise<unknown>;
}

/**
 * 作废/取消单据的统一确认弹窗：原因必填（空值拦截并提示），
 * 确认按钮转圈直至 onConfirm 的 Promise 结束。作废类交互的唯一实现。
 * 基于 discrete dialog 实现，组件内外均可直接调用。
 */
export function confirmWithReason({
  title,
  placeholder,
  okText = '确认',
  cancelText = '返回',
  emptyMessage = '请填写原因',
  rows = 3,
  maxLength = 200,
  onConfirm,
}: ConfirmWithReasonOptions) {
  const reason = ref('');
  const d = dialog.create({
    title,
    content: () =>
      h(NInput, {
        type: 'textarea',
        placeholder,
        maxlength: maxLength,
        rows,
        value: reason.value,
        'onUpdate:value': (v: string) => {
          reason.value = v;
        },
      }),
    positiveText: okText,
    negativeText: cancelText,
    onPositiveClick: () => {
      const value = reason.value.trim();
      if (!value) {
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
