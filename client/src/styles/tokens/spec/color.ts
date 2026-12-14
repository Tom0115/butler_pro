export const STEP_LIST = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

export type Step = (typeof STEP_LIST)[number];

export const RAMP_KEYS = ['neutral', 'primary', 'info', 'success', 'warning', 'error'] as const;

export type RampKey = (typeof RAMP_KEYS)[number];

export type ChromaTuple = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface RampSpec {
  readonly key: RampKey;
  readonly hue: readonly [number, number];
  readonly chroma: ChromaTuple;
  readonly targets?: Partial<Record<Step, number>>;
}

export const ANCHOR_LIGHTNESS: Partial<Record<Step, number>> = {
  50: 0.975,
  100: 0.945,
  200: 0.905,
  300: 0.845,
  900: 0.28,
  950: 0.19,
};

export const DEFAULT_CONTRAST_TARGETS: Partial<Record<Step, number>> = {
  400: 2.4,
  500: 3.5,
  600: 4.7,
  700: 7.2,
  800: 10,
};

export const CONTRAST_FLOORS: ReadonlyArray<{
  readonly step: Step;
  readonly floor: number;
  readonly except?: Partial<Record<RampKey, number>>;
}> = [
  { step: 400, floor: 2.2 },
  { step: 500, floor: 3.3, except: { warning: 2.5 } },
  { step: 600, floor: 4.5, except: { warning: 3.0 } },
  { step: 700, floor: 7.0 },
  { step: 800, floor: 9.5 },
];

export const BADGE_CONTRAST_FLOOR = 5.9;

export const MAX_CHROMA_DROP = 0.0015;

export const RAMP_SPECS: readonly RampSpec[] = [
  {
    key: 'neutral',
    hue: [250, 246],
    chroma: [0.004, 0.005, 0.007, 0.01, 0.013, 0.015, 0.016, 0.015, 0.015, 0.016, 0.018],
    targets: { 500: 4.6, 600: 5.8 },
  },
  {
    key: 'primary',
    hue: [254, 262],
    chroma: [0.012, 0.026, 0.046, 0.078, 0.135, 0.155, 0.163, 0.15, 0.128, 0.102, 0.068],
  },
  {
    key: 'info',
    hue: [224, 220],
    chroma: [0.016, 0.036, 0.06, 0.08, 0.098, 0.108, 0.098, 0.08, 0.066, 0.048, 0.033],
  },
  {
    key: 'success',
    hue: [152, 146],
    chroma: [0.03, 0.048, 0.075, 0.1, 0.118, 0.128, 0.132, 0.122, 0.105, 0.085, 0.055],
  },
  {
    key: 'warning',
    hue: [68, 56],
    chroma: [0.014, 0.031, 0.056, 0.102, 0.15, 0.155, 0.145, 0.108, 0.09, 0.068, 0.045],
    targets: { 400: 2.3, 500: 2.7, 600: 3.2 },
  },
  {
    key: 'error',
    hue: [28, 24],
    chroma: [0.012, 0.028, 0.05, 0.084, 0.14, 0.16, 0.17, 0.158, 0.135, 0.108, 0.07],
  },
];
