export type IconButtonSize = 'xs' | 'md' | 'lg';
export type IconButtonHost = 'button' | 'span';

export const ICON_BUTTON_BASE =
  'flex shrink-0 items-center justify-center transition-colors';

export const ICON_BUTTON_SIZES: Record<IconButtonSize, string> = {
  xs: 'size-4 rounded-minor text-14',
  md: 'size-8 rounded-chip text-16',
  lg: 'size-10 rounded-control text-18',
};

export const ICON_BUTTON_COLOR =
  'cursor-pointer text-(--bp-icon-secondary) hover:bg-(--bp-icon-hover) active:bg-(--bp-icon-pressed)';

export const ICON_BUTTON_DISABLED =
  'pointer-events-none cursor-default text-(--bp-icon-disabled)';

export interface IconButtonClassOptions {
  size?: IconButtonSize;
  color?: string;
  disabled?: boolean;
  as?: IconButtonHost;
}

export function iconButtonClass(options: IconButtonClassOptions = {}): string {
  const size = options.size ?? 'md';
  const state = options.disabled
    ? ICON_BUTTON_DISABLED
    : (options.color ?? ICON_BUTTON_COLOR);
  return [ICON_BUTTON_BASE, ICON_BUTTON_SIZES[size], state].join(' ');
}
