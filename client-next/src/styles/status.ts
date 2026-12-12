export type StatusTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

export const TONE_VARS: Record<StatusTone, { bg: string; text: string }> = {
  neutral: { bg: 'var(--bp-surface-muted)', text: 'var(--bp-text-sub)' },
  primary: { bg: 'var(--bp-primary-bg)', text: 'var(--bp-primary)' },
  success: { bg: 'var(--bp-success-bg)', text: 'var(--bp-success-text)' },
  warning: { bg: 'var(--bp-warning-bg)', text: 'var(--bp-warning-text)' },
  danger: { bg: 'var(--bp-error-bg)', text: 'var(--bp-error-text)' },
  info: { bg: 'var(--bp-info-bg)', text: 'var(--bp-info-text)' },
};
