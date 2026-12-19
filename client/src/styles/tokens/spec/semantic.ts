import { lightTheme } from 'naive-ui';
import { mixHex, withAlpha } from '../engine/color-utils.ts';
import type { Palette, Ramp } from '../engine/oklch.ts';
import type { ScaleTokens } from './scale.ts';

function buildHueTokens(ramp: Ramp) {
  return {
    base: ramp[600],
    hover: ramp[500],
    pressed: ramp[700],
    bg: ramp[100],
    tint: ramp[50],
    border: ramp[200],
    text: ramp[700],
  } as const;
}

const naiveCommon = lightTheme.common;

const buildInk = (palette: Palette) =>
  ({
    strong: naiveCommon.textColor1,
    body: naiveCommon.textColor2,
    label: naiveCommon.textColor1,
    secondary: naiveCommon.textColor3,
    aux: naiveCommon.textColor3,
    placeholder: naiveCommon.placeholderColor,
    disabled: naiveCommon.textColorDisabled,
    inverse: palette.white,
  }) as const;

export function createSemantic(palette: Palette, scale: ScaleTokens) {
  const shadowBase = palette.neutral[950];
  const ink = buildInk(palette);
  return {
    plane: {
      canvas: palette.neutral[50],
      card: palette.white,
      elevated: palette.white,
      header: mixHex(palette.neutral[50], palette.white, 0.5),
      sunken: palette.neutral[100],
    },
    state: {
      hover: withAlpha(palette.neutral[900], 0.045),
      selected: palette.primary[100],
      veilHover: withAlpha(palette.neutral[900], 0.08),
      veilPressed: withAlpha(palette.neutral[900], 0.12),
    },
    ink,
    icon: {
      strong: naiveCommon.closeIconColor,
      secondary: naiveCommon.closeIconColor,
      placeholder: naiveCommon.clearColor,
      disabled: naiveCommon.iconColorDisabled,
      inverse: palette.white,
    } as const,
    line: {
      hairline: withAlpha(palette.neutral[900], 0.06),
      divider: withAlpha(palette.neutral[900], 0.12),
    },
    primary: buildHueTokens(palette.primary),
    success: buildHueTokens(palette.success),
    warning: buildHueTokens(palette.warning),
    error: buildHueTokens(palette.error),
    info: buildHueTokens(palette.info),
    elevation: {
      card: `0 1px 3px ${withAlpha(shadowBase, 0.08)}, 0 1px 2px ${withAlpha(shadowBase, 0.04)}`,
      overlay: `0 4px 12px ${withAlpha(shadowBase, 0.1)}`,
    },
    corner: {
      minor: scale.radius.xs,
      chip: scale.radius.sm,
      control: scale.radius.md,
      container: scale.radius.lg,
      overlay: scale.radius.xl,
    },
  } as const;
}

export type SemanticTokens = ReturnType<typeof createSemantic>;
