import type { ThemeConfig } from 'antdv-next';
import { fontSize, lineHeight, palette, radius, seed, semantic } from '../tokens/index.ts';

const px = (value: string) => Number.parseFloat(value);
const ratio = (line: string, size: string) => px(line) / px(size);

export const componentTokens: NonNullable<ThemeConfig['components']> = {
  Button: {
    defaultShadow: 'none',
    primaryShadow: 'none',
    dangerShadow: 'none',
    defaultHoverBg: semantic.surfaceMuted,
    defaultActiveBg: semantic.surfaceShade,
    borderColorDisabled: semantic.lineWeak,
    defaultBgDisabled: semantic.surfaceMuted,
    contentFontSizeSM: px(fontSize.sm),
    paddingInline: '14px',
    paddingInlineSM: '10px',
    paddingInlineLG: '18px',
  },
  Tag: {
    defaultBg: semantic.surfaceMuted,
    defaultColor: semantic.textSub,
    solidTextColor: semantic.textInvert,
  },
  Form: {
    labelColor: semantic.textSub,
    labelFontSize: px(fontSize.base),
    labelHeight: px(seed.controlHeightMedium),
    itemMarginBottom: 16,
    labelRequiredMarkColor: semantic.error,
  },
  Select: {
    optionSelectedBg: semantic.primaryBg,
    optionSelectedColor: semantic.primary,
    optionActiveBg: semantic.surfaceMuted,
    optionFontSize: px(fontSize.base),
    optionLineHeight: ratio(lineHeight.base, fontSize.base),
    optionHeight: px(seed.controlHeightMedium),
    selectorBg: semantic.surface,
    hoverBorderColor: palette.blue[300],
    activeBorderColor: semantic.primary,
    activeOutlineColor: semantic.focusRing,
  },
  Modal: {
    headerBg: semantic.surface,
    contentBg: semantic.surface,
    footerBg: semantic.surface,
    titleColor: semantic.textStrong,
    titleFontSize: px(fontSize.lg),
    titleLineHeight: ratio(lineHeight.lg, fontSize.lg),
    contentPadding: '24px',
  },
  Card: {
    headerBg: semantic.surface,
    headerFontSize: px(fontSize.lg),
    bodyPadding: 24,
    headerPadding: 16,
  },
  Menu: {
    itemSelectedBg: semantic.primaryBg,
    itemSelectedColor: semantic.primary,
    itemHoverBg: semantic.surfaceMuted,
    itemColor: semantic.textSub,
    itemHeight: px(seed.controlHeightMedium),
    itemBorderRadius: px(radius.md),
    subMenuItemBorderRadius: px(radius.md),
    subMenuItemBg: semantic.surface,
    popupBg: semantic.surface,
  },
  Pagination: {
    itemBg: semantic.surface,
    itemActiveBg: semantic.primaryBg,
    itemActiveColor: semantic.primary,
    itemActiveColorHover: semantic.primaryHover,
    itemLinkBg: semantic.surface,
  },
  Tabs: {
    itemColor: semantic.textSub,
    itemActiveColor: semantic.textBody,
    itemHoverColor: semantic.primary,
    itemSelectedColor: semantic.primary,
    inkBarColor: semantic.primary,
    titleFontSize: px(fontSize.base),
  },
  Alert: {
    containerBorderRadius: px(radius.md),
  },
};
