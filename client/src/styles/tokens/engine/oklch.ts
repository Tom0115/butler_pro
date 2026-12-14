import {
  ANCHOR_LIGHTNESS,
  BADGE_CONTRAST_FLOOR,
  CONTRAST_FLOORS,
  DEFAULT_CONTRAST_TARGETS,
  MAX_CHROMA_DROP,
  RAMP_KEYS,
  RAMP_SPECS,
  STEP_LIST,
  type RampKey,
  type RampSpec,
  type Step,
} from '../spec/color.ts';

export type Ramp = Record<Step, string>;

export type Palette = {
  readonly white: string;
} & Record<RampKey, Ramp>;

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

const inGamut = (rgb: readonly [number, number, number]) => rgb.every((v) => v >= -0.0001 && v <= 1.0001);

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

function solveLightness(C: number, H: number, target: number): number {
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

interface ResolvedStep {
  readonly step: Step;
  readonly hex: string;
  readonly y: number;
  readonly chroma: number;
  readonly requestedChroma: number;
}

interface ResolvedRamp {
  readonly key: RampKey;
  readonly steps: readonly ResolvedStep[];
}

function buildRamp(spec: RampSpec): ResolvedRamp {
  const steps = STEP_LIST.map((step, index) => {
    const t = index / (STEP_LIST.length - 1);
    const H = spec.hue[0] + (spec.hue[1] - spec.hue[0]) * t;
    const C = spec.chroma[index];
    const target = spec.targets && step in spec.targets ? spec.targets[step]! : DEFAULT_CONTRAST_TARGETS[step]!;
    const L = step in ANCHOR_LIGHTNESS ? ANCHOR_LIGHTNESS[step]! : solveLightness(C, H, target);
    const { hex, y, chroma } = resolveOklch(L, C, H);
    return { step, hex, y, chroma, requestedChroma: C };
  });
  return { key: spec.key, steps };
}

function assertRamps(ramps: readonly ResolvedRamp[]): void {
  const violations: string[] = [];
  for (const ramp of ramps) {
    const stepMap = new Map<Step, ResolvedStep>(ramp.steps.map((s) => [s.step, s]));
    for (const { step, floor, except } of CONTRAST_FLOORS) {
      const effective = except?.[ramp.key] ?? floor;
      const ratio = contrastVsWhite(stepMap.get(step)!.y);
      if (ratio < effective) {
        violations.push(`${ramp.key}-${step} 对白 ${ratio.toFixed(2)} < ${effective}`);
      }
    }
    const badgePair = contrastPair(stepMap.get(700)!.y, stepMap.get(100)!.y);
    if (badgePair < BADGE_CONTRAST_FLOOR) {
      violations.push(`${ramp.key} 700-on-100 ${badgePair.toFixed(2)} < ${BADGE_CONTRAST_FLOOR}`);
    }
    for (const step of ramp.steps) {
      if (step.requestedChroma - step.chroma > MAX_CHROMA_DROP) {
        violations.push(`${ramp.key}-${step.step} 触发降色度兜底（参数超出 sRGB 色域上限）`);
      }
    }
  }
  if (violations.length) {
    throw new Error(`[oklch] 色阶断言失败：\n${violations.map((v) => `  - ${v}`).join('\n')}`);
  }
}

function toRampRecord(ramp: ResolvedRamp): Ramp {
  return Object.fromEntries(ramp.steps.map((s) => [s.step, s.hex])) as Ramp;
}

export function buildPalette(): Palette {
  const ramps = RAMP_SPECS.map(buildRamp);
  assertRamps(ramps);
  const byKey = new Map<RampKey, Ramp>(ramps.map((r) => [r.key, toRampRecord(r)]));
  const result: Record<string, unknown> = { white: '#ffffff' };
  for (const key of RAMP_KEYS) {
    const ramp = byKey.get(key);
    if (!ramp) {
      throw new Error(`[oklch] 缺少色阶定义: ${key}`);
    }
    result[key] = ramp;
  }
  return result as Palette;
}
