import type { MessageInstance } from 'antd/es/message/interface';

/**
 * B2 错误提示桥：AntD 6 的 message 必须在 <App> 上下文内取实例，
 * 而 axios 拦截器在 React 树之外——由 <App> 挂载时注入实例到这里，
 * 拦截器即可统一弹错（9.4"唯一弹点"约定的落地件）。
 */
let messageInstance: MessageInstance | null = null;

export function setMessageInstance(inst: MessageInstance) {
  messageInstance = inst;
}

export function toastError(message: string) {
  messageInstance?.error(message);
}
