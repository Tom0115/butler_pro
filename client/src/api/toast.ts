import { createDiscreteApi } from 'naive-ui';
import { dateZhCN, zhCN } from 'naive-ui';

/**
 * B2 错误提示桥（Vue 版）：message/dialog 统一经这里创建的 discrete 实例弹出，
 * axios 拦截器与组件外的命令式确认共用，不依赖组件树 Provider——
 * 拦截器"唯一弹点"约定（9.4）的落地件。
 */
const { message, dialog } = createDiscreteApi(['message', 'dialog'], {
  configProviderProps: { locale: zhCN, dateLocale: dateZhCN },
});

/** 命令式 dialog（作废/取消单据确认等），组件内请优先使用 confirmWithReason */
export { dialog };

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
