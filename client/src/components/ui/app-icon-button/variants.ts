export type IconButtonSize = 'xs' | 'md' | 'lg';
export type IconButtonTone = 'default' | 'muted' | 'accent';
export type IconButtonHost = 'button' | 'span';

export const ICON_BUTTON_BASE =
  'flex shrink-0 items-center justify-center transition-colors';

export const ICON_BUTTON_SIZES: Record<IconButtonSize, string> = {
  xs: 'size-4 rounded-minor text-14',
  md: 'size-8 rounded-chip text-16',
  lg: 'size-10 rounded-control text-18',
};

export const ICON_BUTTON_TONES: Record<IconButtonTone, string> = {
  default:
    'cursor-pointer text-(--bp-icon-secondary) hover:bg-state-widget-hover hover:text-(--bp-icon-strong) active:bg-state-widget-pressed',
  muted:
    'cursor-pointer text-(--bp-icon-placeholder) hover:bg-state-widget-hover hover:text-(--bp-icon-secondary) active:bg-state-widget-pressed',
  accent:
    'cursor-pointer text-(--bp-icon-secondary) hover:bg-primary-bg hover:text-primary-text active:bg-primary-border',
};

export const ICON_BUTTON_DISABLED = 'cursor-default text-(--bp-icon-disabled)';

export interface IconButtonClassOptions {
  size?: IconButtonSize;
  tone?: IconButtonTone;
  disabled?: boolean;
  as?: IconButtonHost;
}

export function iconButtonClass(options: IconButtonClassOptions = {}): string {
  const size = options.size ?? 'md';
  const tone = options.tone ?? 'default';
  const host = options.as ?? 'button';
  const state = options.disabled
    ? [ICON_BUTTON_DISABLED, host === 'span' ? 'pointer-events-none' : ''].filter(Boolean).join(' ')
    : ICON_BUTTON_TONES[tone];
  return [ICON_BUTTON_BASE, ICON_BUTTON_SIZES[size], state].join(' ');
}
