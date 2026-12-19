export type IconButtonSize = 'xs' | 'md' | 'lg';
export type IconButtonHost = 'button' | 'span';

export const ICON_BUTTON_SIZE_CLASS: Record<IconButtonSize, string> = {
  xs: 'ib-size-xs',
  md: 'ib-size-md',
  lg: 'ib-size-lg',
};

export function iconButtonSizeClass(size: IconButtonSize = 'md'): string {
  return ICON_BUTTON_SIZE_CLASS[size];
}
