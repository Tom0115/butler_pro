const STEP_LIST = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

export type Step = (typeof STEP_LIST)[number];

const ANCHOR_L: Partial<Record<Step, number>> = {
  50: 0.975,
  100: 0.945,
  200: 0.905,
  300: 0.845,
  900: 0.28,
  950: 0.19,
};

const CONTRAST_TARGETS: Partial<Record<Step, number>> = {
  400: 2.4,
  500: 3.5,
  600: 4.7,
  700: 7.2,
  800: 10,
};

type RampParams = {
  key: 'neutral' | 'primary' | 'info' | 'success' | 'warning' | 'danger';
  hue: [number, number];
  chroma: [number, number, number, number, number, number, number, number, number, number, number];
  targets?: Partial<Record<Step, number>>;
};

const RAMP_DEFS: RampParams[] = [
  { key: 'neutral', hue: [250, 246], chroma: [0.004, 0.005, 0.007, 0.01, 0.013, 0.015, 0.017, 0.018, 0.02, 0.024, 0.027], targets: { 500: 4.6, 600: 5.8 } },
  { key: 'primary', hue: [254, 262], chroma: [0.012, 0.026, 0.046, 0.078, 0.135, 0.155, 0.163, 0.15, 0.128, 0.102, 0.068] },
  { key: 'info', hue: [224, 220], chroma: [0.016, 0.036, 0.06, 0.08, 0.098, 0.108, 0.098, 0.08, 0.066, 0.048, 0.033] },
  { key: 'success', hue: [152, 146], chroma: [0.03, 0.048, 0.075, 0.1, 0.118, 0.128, 0.132, 0.122, 0.105, 0.085, 0.055] },
  { key: 'warning', hue: [62, 48], chroma: [0.014, 0.031, 0.056, 0.102, 0.155, 0.165, 0.155, 0.12, 0.095, 0.07, 0.048], targets: { 400: 2.3, 500: 2.7, 600: 3.2 } },
  { key: 'danger', hue: [24, 16], chroma: [0.012, 0.028, 0.05, 0.084, 0.14, 0.16, 0.17, 0.158, 0.135, 0.108, 0.07] },
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function oklchToLinearRgb(L: number, C: number, H: number): [number, number, number] {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);
  const l = L + 0.3963377774 * a + 0.2158037573 * b;
  const m = L - 0.1055613458 * a - 0.0638541728 * b;
  const s = L - 0.0894841775 * a - 1.291485548 * b;
  const l3 = l * l * l;
  const m3 = m * m * m;
  const s3 = s * s * s;
  return [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
}

const inGamut = (rgb: number[]) => rgb.every((v) => v >= -0.0001 && v <= 1.0001);

function gammaEncode(v: number): number {
  const t = clamp01(v);
  return t <= 0.0031308 ? 12.92 * t : 1.055 * Math.pow(t, 1 / 2.4) - 0.055;
}

function resolveOklch(L: number, C: number, H: number): { y: number; hex: string; chroma: number } {
  let c = C;
  let rgb = oklchToLinearRgb(L, c, H);
  while (!inGamut(rgb) && c > 0.0005) {
    c = Math.max(0, c - 0.001);
    rgb = oklchToLinearRgb(L, c, H);
  }
  const clamped = rgb.map(clamp01);
  const channels = clamped.map((v) => Math.round(gammaEncode(v) * 255));
  const hex = '#' + channels.map((v) => v.toString(16).padStart(2, '0')).join('');
  const y = 0.2126 * clamped[0] + 0.7152 * clamped[1] + 0.0722 * clamped[2];
  return { y, hex, chroma: c };
}

function solveL(C: number, H: number, target: number): number {
  let lo = 0.2;
  let hi = 0.9;
  for (let i = 0; i < 48; i += 1) {
    const mid = (lo + hi) / 2;
    const { y } = resolveOklch(mid, C, H);
    if (1.05 / (y + 0.05) > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const contrastVsWhite = (y: number) => 1.05 / (y + 0.05);

function contrastPair(yA: number, yB: number): number {
  const hi = Math.max(yA, yB);
  const lo = Math.min(yA, yB);
  return (hi + 0.05) / (lo + 0.05);
}

type ResolvedStep = { step: Step; hex: string; y: number; chroma: number };
type ResolvedRamp = { key: RampParams['key']; steps: ResolvedStep[] };

function buildRamp(def: RampParams): ResolvedRamp {
  const steps = STEP_LIST.map((step, index) => {
    const t = index / (STEP_LIST.length - 1);
    const H = def.hue[0] + (def.hue[1] - def.hue[0]) * t;
    const C = def.chroma[index];
    const target = def.targets && step in def.targets ? (def.targets[step] as number) : (CONTRAST_TARGETS[step] as number);
    const L = step in ANCHOR_L ? (ANCHOR_L[step] as number) : solveL(C, H, target);
    const { hex, y, chroma } = resolveOklch(L, C, H);
    return { step, hex, y, chroma };
  });
  return { key: def.key, steps };
}

function assertRamps(ramps: ResolvedRamp[]): void {
  const violations: string[] = [];
  const byStep = (ramp: ResolvedRamp, step: Step) => ramp.steps.find((s) => s.step === step) as ResolvedStep;
  const floors: Array<{ step: Step; floor: number; except?: Partial<Record<RampParams['key'], number>> }> = [
    { step: 400, floor: 2.2 },
    { step: 500, floor: 3.3, except: { warning: 2.5 } },
    { step: 600, floor: 4.5, except: { warning: 3.0 } },
    { step: 700, floor: 7.0 },
    { step: 800, floor: 9.5 },
  ];
  for (const ramp of ramps) {
    for (const { step, floor, except } of floors) {
      const effective = except?.[ramp.key] ?? floor;
      const ratio = contrastVsWhite(byStep(ramp, step).y);
      if (ratio < effective) violations.push(`${ramp.key}-${step} 对白 ${ratio.toFixed(2)} < ${effective}`);
    }
    const badgePair = contrastPair(byStep(ramp, 700).y, byStep(ramp, 100).y);
    if (badgePair < 5.9) violations.push(`${ramp.key} 700-on-100 ${badgePair.toFixed(2)} < 5.9`);
    for (const step of ramp.steps) {
      const requested = (RAMP_DEFS.find((d) => d.key === ramp.key) as RampParams).chroma[ramp.steps.indexOf(step)];
      if (requested - step.chroma > 0.0015) {
        violations.push(`${ramp.key}-${step.step} 触发降色度兜底（参数超出 sRGB 色域上限）`);
      }
    }
  }
  if (violations.length) {
    throw new Error(`[oklch] 色阶断言失败：\n${violations.map((v) => `  - ${v}`).join('\n')}`);
  }
}

export type Ramp = Record<Step, string>;

export interface Palette {
  white: string;
  neutral: Ramp;
  primary: Ramp;
  info: Ramp;
  success: Ramp;
  warning: Ramp;
  danger: Ramp;
}

function rampOf(ramp: ResolvedRamp): Ramp {
  return Object.fromEntries(ramp.steps.map((s) => [s.step, s.hex])) as Ramp;
}

export function buildPalette(): Palette {
  const ramps = RAMP_DEFS.map(buildRamp);
  assertRamps(ramps);
  const [neutral, primary, info, success, warning, danger] = ramps.map(rampOf);
  return { white: '#ffffff', neutral, primary, info, success, warning, danger };
}

export const stepList = STEP_LIST;
