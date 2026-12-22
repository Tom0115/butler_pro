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
    rootClass: 'border-info-border bg-info-tint',
    iconClass: 'text-info',
  },
  success: {
    iconName: 'circle-check',
    rootClass: 'border-success-border bg-success-tint',
    iconClass: 'text-success',
  },
  warning: {
    iconName: 'triangle-alert',
    rootClass: 'border-warning-border bg-warning-tint',
    iconClass: 'text-warning',
  },
  error: {
    iconName: 'circle-x',
    rootClass: 'border-error-border bg-error-tint',
    iconClass: 'text-error',
  },
};
