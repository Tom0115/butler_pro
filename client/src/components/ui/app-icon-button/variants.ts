export type IconButtonSize = 'xs' | 'md' | 'lg';
export type IconButtonTone = 'default' | 'muted' | 'accent';
export type IconButtonHost = 'button' | 'span';

export const ICON_BUTTON_BASE =
  'flex shrink-0 items-center justify-center transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring';

export const ICON_BUTTON_SIZES: Record<IconButtonSize, string> = {
  xs: 'size-4 rounded-minor text-14',
  md: 'size-8 rounded-chip text-16',
  lg: 'size-10 rounded-control text-16',
};

export const ICON_BUTTON_TONES: Record<IconButtonTone, string> = {
  default:
    'cursor-pointer text-icon-secondary hover:bg-surface-veil-hover hover:text-icon-strong active:bg-surface-veil-pressed',
  muted:
    'cursor-pointer text-icon-placeholder hover:bg-surface-veil-hover hover:text-icon-secondary active:bg-surface-veil-pressed',
  accent:
    'cursor-pointer text-icon-secondary hover:bg-surface-selected hover:text-primary-text active:bg-primary-border',
};

export const ICON_BUTTON_DISABLED = 'cursor-default text-icon-disabled';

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
