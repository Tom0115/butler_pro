import { clampChroma, formatHex, wcagLuminance } from 'culori';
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

function resolveOklch(L: number, C: number, H: number): { hex: string; y: number; chroma: number } {
  const fitted = clampChroma({ mode: 'oklch', l: L, c: C, h: H }, 'rgb');
  const hex = formatHex(fitted)!;
  return { hex, y: wcagLuminance(hex), chroma: fitted.c };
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
