import type { ThemeConfig } from 'antdv-next';
import {
  fontFamily,
  fontSize,
  lineHeight,
  radius,
  seed,
  semantic,
  shadow,
} from '../tokens/index.ts';

const px = (value: string) => Number.parseFloat(value);
const ratio = (line: string, size: string) => px(line) / px(size);

export const baseTokens: NonNullable<ThemeConfig['token']> = {
  fontFamily,
  fontSize: px(fontSize.base),
  fontSizeSM: px(fontSize.sm),
  fontSizeLG: px(fontSize.lg),
  fontSizeXL: px(fontSize.xl),
  fontSizeHeading1: px(fontSize.xxl),
  fontSizeHeading2: px(fontSize.xl),
  fontSizeHeading3: px(fontSize.lg),
  fontSizeHeading4: px(fontSize.base),
  fontSizeHeading5: px(fontSize.sm),
  lineHeight: ratio(lineHeight.base, fontSize.base),
  lineHeightSM: ratio(lineHeight.sm, fontSize.sm),
  lineHeightLG: ratio(lineHeight.lg, fontSize.lg),
  borderRadius: px(radius.md),
  borderRadiusSM: px(radius.xs),
  borderRadiusXS: px(radius.xs),
  borderRadiusLG: px(radius.lg),
  borderRadiusOuter: px(radius.xs),
  controlHeight: px(seed.controlHeightMedium),
  controlHeightSM: px(seed.controlHeightSmall),
  controlHeightLG: px(seed.controlHeightLarge),
  controlOutline: semantic.focusRing,
  controlOutlineWidth: 2,
  boxShadow: shadow.xs,
  boxShadowSecondary: shadow.sm,
  boxShadowTertiary: shadow.md,
};
