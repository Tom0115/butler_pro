import { RAMP_KEYS } from '../spec/color.ts';
import { scaleSpec } from '../spec/scale.ts';
import { createSemantic, type SemanticTokens } from '../spec/semantic.ts';
import { toKebabCase } from './color-utils.ts';
import { buildPalette, type Palette } from './oklch.ts';

export interface CompiledTokens {
  readonly tokensTs: string;
  readonly varsCss: string;
  readonly tailwindCss: string;
}

const HUE_GROUPS = ['primary', 'success', 'warning', 'error', 'info'] as const;

function buildCssEntries(palette: Palette, semantic: SemanticTokens) {
  const vars: Array<[string, string]> = [];
  const twColors: Array<[string, string]> = [];

  vars.push(['--bp-white', palette.white]);
  for (const key of RAMP_KEYS) {
    for (const [step, hex] of Object.entries(palette[key])) {
      vars.push([`--bp-${key}-${step}`, hex]);
    }
  }

  for (const [key, value] of Object.entries(semantic.plane)) {
    const kebab = toKebabCase(key);
    const varName = `--bp-plane-${kebab}`;
    vars.push([varName, value]);
    twColors.push([`--color-plane-${kebab}`, varName]);
  }

  for (const [key, value] of Object.entries(semantic.state)) {
    const kebab = toKebabCase(key);
    const varName = `--bp-state-${kebab}`;
    vars.push([varName, value]);
    twColors.push([`--color-state-${kebab}`, varName]);
  }

  for (const [key, value] of Object.entries(semantic.ink)) {
    const kebab = toKebabCase(key);
    const varName = `--bp-ink-${kebab}`;
    vars.push([varName, value]);
    twColors.push([`--color-${kebab}`, varName]);
  }

  for (const [key, value] of Object.entries(semantic.icon)) {
    const kebab = toKebabCase(key);
    const varName = `--bp-icon-${kebab}`;
    vars.push([varName, value]);
    twColors.push([`--color-icon-${kebab}`, varName]);
  }

  for (const [key, value] of Object.entries(semantic.line)) {
    const kebab = toKebabCase(key);
    const varName = `--bp-line-${kebab}`;
    vars.push([varName, value]);
    twColors.push([`--color-line-${kebab}`, varName]);
  }

  for (const [key, value] of Object.entries(semantic.stroke)) {
    const kebab = toKebabCase(key);
    const varName = `--bp-stroke-${kebab}`;
    vars.push([varName, value]);
    twColors.push([`--color-stroke-${kebab}`, varName]);
  }

  for (const hue of HUE_GROUPS) {
    for (const [key, value] of Object.entries(semantic[hue])) {
      const suffix = key === 'base' ? '' : `-${toKebabCase(key)}`;
      const varName = `--bp-${hue}${suffix}`;
      vars.push([varName, value]);
      twColors.push([`--color-${hue}${suffix}`, varName]);
    }
  }

  for (const [key, value] of Object.entries(semantic.elevation)) {
    vars.push([`--bp-elevation-${toKebabCase(key)}`, value]);
  }

  for (const [key, value] of Object.entries(semantic.corner)) {
    vars.push([`--bp-corner-${toKebabCase(key)}`, value]);
  }

  vars.push(['--bp-font-sans', scaleSpec.font.sans]);
  vars.push(['--bp-font-mono', scaleSpec.font.mono]);

  for (const [key, value] of Object.entries(scaleSpec.text)) {
    vars.push([`--bp-text-${key}`, value.size]);
    vars.push([`--bp-text-${key}-lh`, value.lineHeight]);
  }

  for (const [key, value] of Object.entries(scaleSpec.spacing)) {
    vars.push([`--bp-sp-${key}`, value]);
  }

  for (const [key, value] of Object.entries(scaleSpec.container)) {
    vars.push([`--bp-container-${toKebabCase(key)}`, value]);
  }

  for (const [key, value] of Object.entries(scaleSpec.layout)) {
    vars.push([`--bp-layout-${toKebabCase(key)}`, `${value}px`]);
  }

  for (const [key, value] of Object.entries(scaleSpec.motion)) {
    vars.push([`--bp-${toKebabCase(key)}`, value]);
  }

  for (const [key, value] of Object.entries(scaleSpec.zIndex)) {
    vars.push([`--bp-z-${toKebabCase(key)}`, String(value)]);
  }

  return { vars, twColors };
}

function assertCssIntegrity(varsCss: string, tailwindCss: string): void {
  const declared = new Set<string>();
  for (const match of varsCss.matchAll(/(--bp-[a-z0-9-]+)\s*:/g)) {
    declared.add(match[1]);
  }
  const missing: string[] = [];
  for (const match of tailwindCss.matchAll(/var\((--bp-[a-z0-9-]+)\)/g)) {
    if (!declared.has(match[1])) {
      missing.push(match[1]);
    }
  }
  if (missing.length) {
    throw new Error(`[tokens] Tailwind 桥接引用了未声明的 CSS 变量：\n${missing.map((m) => `  - ${m}`).join('\n')}`);
  }
}

export function compileTokens(): CompiledTokens {
  const palette = buildPalette();
  const semantic = createSemantic(palette, scaleSpec);
  const { vars, twColors } = buildCssEntries(palette, semantic);

  const tokensTs = [
    `export const palette = ${JSON.stringify(palette, null, 2)} as const;`,
    `export const semantic = ${JSON.stringify(semantic, null, 2)} as const;`,
    `export const scale = ${JSON.stringify(scaleSpec, null, 2)} as const;`,
    '',
  ].join('\n');

  const varsCss = [':root {', ...vars.map(([k, v]) => `  ${k}: ${v};`), '}', ''].join('\n');

  const twLines: string[] = ['@theme inline {'];
  twLines.push(`  --spacing: ${scaleSpec.spacingUnit};`);
  for (const [key] of Object.entries(scaleSpec.container)) {
    const kebab = toKebabCase(key);
    twLines.push(`  --container-${kebab}: var(--bp-container-${kebab});`);
  }
  for (const [key] of Object.entries(scaleSpec.layout)) {
    const kebab = toKebabCase(key);
    twLines.push(`  --spacing-${kebab}: var(--bp-layout-${kebab});`);
  }
  for (const [utility, varName] of twColors) {
    twLines.push(`  ${utility}: var(${varName});`);
  }
  twLines.push('  --font-sans: var(--bp-font-sans);');
  twLines.push('  --font-mono: var(--bp-font-mono);');
  for (const key of Object.keys(scaleSpec.text)) {
    twLines.push(`  --text-${key}: var(--bp-text-${key});`);
    twLines.push(`  --text-${key}--line-height: var(--bp-text-${key}-lh);`);
  }
  twLines.push('  --radius-*: initial;');
  for (const key of Object.keys(semantic.corner)) {
    const kebab = toKebabCase(key);
    twLines.push(`  --radius-${kebab}: var(--bp-corner-${kebab});`);
  }
  for (const key of Object.keys(semantic.elevation)) {
    const kebab = toKebabCase(key);
    twLines.push(`  --shadow-${kebab}: var(--bp-elevation-${kebab});`);
  }
  twLines.push('  --ease-standard: var(--bp-ease-standard);');
  twLines.push('  --ease-exit: var(--bp-ease-exit);');
  twLines.push('  --default-transition-duration: var(--bp-slow);');
  twLines.push('  --default-transition-timing-function: var(--bp-ease-standard);');
  twLines.push('}', '');

  const tailwindCss = twLines.join('\n');
  assertCssIntegrity(varsCss, tailwindCss);

  return { tokensTs, varsCss, tailwindCss };
}
