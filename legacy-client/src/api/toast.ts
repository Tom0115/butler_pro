import { h } from 'vue';
import { NButton, createDiscreteApi } from 'naive-ui';
import { dateZhCN, zhCN } from 'naive-ui';
import { buildNaiveThemeOverrides } from '../styles/naive-theme';

/**
 * B2 错误提示桥（Vue 版）：message/dialog 统一经这里创建的 discrete 实例弹出，
 * axios 拦截器与组件外的命令式确认共用，不依赖组件树 Provider——
 * 拦截器"唯一弹点"约定（frontend.md）的落地件。
 */
const { message, dialog } = createDiscreteApi(['message', 'dialog'], {
  // discrete 实例在 n-config-provider 组件树外，此前主题覆盖对它失效（一直跑 naive
  // 默认皮）——补传 themeOverrides 收编进主题单源（styles/tokens.ts）
  configProviderProps: {
    locale: zhCN,
    dateLocale: dateZhCN,
    themeOverrides: buildNaiveThemeOverrides(),
  },
});

/** 命令式 dialog（作废/取消单据确认等），组件内请优先使用 confirmWarning / confirmWithReason */
export { dialog };

/**
 * 警告型确认弹窗（2026-10-08，作废类"警告即确认"范式）：无输入、正键即执行。
 * onPositiveClick 返回 Promise 时 naive 自管 loading（resolve 关闭 / reject 保持），
 * 与 confirmWithReason 的行为契约一致——业务错误 toast 由拦截器统一弹出。
 */
export function confirmWarning({
  title,
  content,
  okText = '确认',
  cancelText = '返回',
  onConfirm,
}: {
  title: string;
  content?: string;
  okText?: string;
  cancelText?: string;
  onConfirm: () => Promise<unknown>;
}) {
  dialog.warning({
    title,
    content,
    positiveText: okText,
    negativeText: cancelText,
    onPositiveClick: () => onConfirm(),
  });
}

export function toastError(text: string) {
  message.error(text);
}

export function toastSuccess(text: string) {
  message.success(text);
}

export function toastWarning(text: string) {
  message.warning(text);
}

export function toastInfo(text: string) {
  message.info(text);
}

// 带动作按钮的成功反馈（如开单成功后给"打印送货单"入口）：文案 + 按钮，替代打断节奏的确认框/
// 二次跳转；duration 内点按钮即关闭并回调，悬停时不倒计时
export function toastAction(text: string, actionLabel: string, onAction: () => void, duration = 8000) {
  const inst = message.success(
    () =>
      h('span', { class: 'inline-flex items-center gap-3' }, [
        text,
        h(
          NButton,
          {
            text: true,
            type: 'primary',
            size: 'small',
            onClick: () => {
              inst.destroy();
              onAction();
            },
          },
          { default: () => actionLabel },
        ),
      ]),
    { duration, keepAliveOnHover: true },
  );
}

// 可撤销操作的反馈（如开单删行）：toastAction 的"撤销"特例
export function toastUndo(text: string, onUndo: () => void, duration = 5000) {
  toastAction(text, '撤销', onUndo, duration);
}
