import { palette } from './palette.gen.ts';
import { tiers } from './tiers.ts';
import { withAlpha } from './derive.ts';

export const surface = {
  canvas: palette.neutral[50],
  card: palette.white,
  sunken: palette.neutral[100],
  hover: palette.neutral[100],
  selected: palette.primary[100],
  disabled: palette.neutral[100],
  dark: palette.neutral[900],
  darkDeep: palette.neutral[950],
  mask: withAlpha(palette.neutral[950], 0.5),
} as const;

export const ink = {
  strong: palette.neutral[900],
  body: palette.neutral[700],
  secondary: palette.neutral[600],
  aux: palette.neutral[500],
  placeholder: palette.neutral[500],
  disabled: palette.neutral[400],
  inverse: palette.white,
  inverseWeak: palette.neutral[300],
} as const;

export const line = {
  divider: palette.neutral[200],
  control: palette.neutral[300],
  controlHover: palette.neutral[400],
  interactive: palette.primary[600],
} as const;

export const focusRing = withAlpha(palette.primary[400], 0.4);

type HueRamp = Record<'50' | '100' | '200' | '500' | '600' | '700', string>;

function hueTier(ramp: HueRamp) {
  return {
    base: ramp[600],
    hover: ramp[500],
    pressed: ramp[700],
    bg: ramp[100],
    surface: ramp[50],
    border: ramp[200],
    text: ramp[700],
  } as const;
}

export const primary = hueTier(palette.primary);
export const success = hueTier(palette.success);
export const warning = hueTier(palette.warning);
export const error = hueTier(palette.danger);
export const info = hueTier(palette.info);

export const elevation = {
  card: tiers.shadow.sm,
  overlay: tiers.shadow.md,
  modal: tiers.shadow.lg,
} as const;

export const corner = {
  minor: tiers.radius.xs,
  chip: tiers.radius.sm,
  control: tiers.radius.md,
  container: tiers.radius.lg,
  overlay: tiers.radius.xl,
} as const;
