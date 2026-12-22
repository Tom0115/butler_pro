import { createDiscreteApi } from 'naive-ui';
import { naiveProviderProps } from '@/styles/adapters/naive/provider-props';

const discrete = createDiscreteApi(['message', 'dialog', 'notification'], {
  configProviderProps: naiveProviderProps,
});

export const message = discrete.message;
export const dialog = discrete.dialog;
export const notification = discrete.notification;

export function toastError(text: string): void {
  message.error(text);
}

export function toastSuccess(text: string): void {
  message.success(text);
}
