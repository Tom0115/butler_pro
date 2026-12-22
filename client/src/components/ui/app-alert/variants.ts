import type { IconName } from '@/components/ui/app-icon/icons';

export const APP_ALERT_TYPES = ['info', 'success', 'warning', 'error'] as const;

export type AppAlertType = (typeof APP_ALERT_TYPES)[number];

interface AppAlertTypeClasses {
  readonly iconName: IconName;
  readonly rootClass: string;
  readonly iconClass: string;
}

export const APP_ALERT_TYPE_CLASSES: Record<AppAlertType, AppAlertTypeClasses> = {
  info: {
    iconName: 'info',
    rootClass: 'aa-skin--info',
    iconClass: 'text-info',
  },
  success: {
    iconName: 'circle-check',
    rootClass: 'aa-skin--success',
    iconClass: 'text-success',
  },
  warning: {
    iconName: 'triangle-alert',
    rootClass: 'aa-skin--warning',
    iconClass: 'text-warning',
  },
  error: {
    iconName: 'circle-x',
    rootClass: 'aa-skin--error',
    iconClass: 'text-error',
  },
};
