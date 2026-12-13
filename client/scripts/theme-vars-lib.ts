import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildPalette } from '../src/styles/tokens/oklch.ts';
import { colorBridge } from '../src/styles/tokens/registry.ts';
import { tiers } from '../src/styles/tokens/tiers.ts';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const clientRoot = join(scriptDir, '..');
const stylesDir = join(clientRoot, 'src', 'styles');
const tokensDir = join(stylesDir, 'tokens');

const semanticUrl = pathToFileURL(join(tokensDir, 'semantic.ts')).href;

type Semantic = typeof import('../src/styles/tokens/semantic.ts');

type Palette = ReturnType<typeof buildPalette>;

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function serializePalette(palette: Palette): string {
  return `export const palette = ${JSON.stringify(palette, null, 2)} as const;\n`;
}

function renderVars(palette: Palette, semantic: Semantic): string {
  const lines: string[] = [':root {'];
  const push = (name: string, value: string) => lines.push(`  ${name}: ${value};`);

  push('--bp-white', palette.white);
  for (const key of ['neutral', 'primary', 'info', 'success', 'warning', 'danger'] as const) {
    for (const [step, hex] of Object.entries(palette[key])) {
      push(`--bp-${key}-${step}`, hex);
    }
  }

  for (const [k, v] of Object.entries(semantic.surface)) push(`--bp-surface-${k}`, v);
  for (const [k, v] of Object.entries(semantic.ink)) push(`--bp-ink-${k}`, v);
  for (const [k, v] of Object.entries(semantic.line)) push(`--bp-line-${k}`, v);
  for (const hue of ['primary', 'success', 'warning', 'error', 'info'] as const) {
    for (const [k, v] of Object.entries(semantic[hue])) push(`--bp-${hue}${k === 'base' ? '' : `-${k}`}`, v);
  }
  push('--bp-ring', semantic.focusRing);
  for (const [k, v] of Object.entries(semantic.elevation)) push(`--bp-shadow-${k}`, v);
  for (const [k, v] of Object.entries(semantic.corner)) push(`--bp-corner-${k}`, v);

  push('--bp-font-sans', tiers.font.sans);
  push('--bp-font-mono', tiers.font.mono);
  for (const [k, v] of Object.entries(tiers.text)) {
    push(`--bp-text-${k}`, v.size);
    push(`--bp-text-${k}-lh`, v.lineHeight);
  }
  for (const [k, v] of Object.entries(tiers.spacing)) push(`--bp-sp-${k}`, v);
  for (const [k, v] of Object.entries(tiers.radius)) push(`--bp-radius-${k}`, v);
  for (const [k, v] of Object.entries(tiers.shadow)) push(`--bp-shadow-${k}`, v);
  for (const [k, v] of Object.entries(tiers.motion)) push(`--bp-${k.replace('ease', 'ease-').toLowerCase()}`, v);
  for (const [k, v] of Object.entries(tiers.zIndex)) push(`--bp-z-${k}`, String(v));

  lines.push('}');
  return lines.join('\n') + '\n';
}

function renderBridge(): string {
  const lines: string[] = ['@theme inline {'];
  for (const [utility, variable] of colorBridge) {
    lines.push(`  ${utility}: var(${variable});`);
  }
  lines.push('  --font-sans: var(--bp-font-sans);');
  lines.push('  --font-mono: var(--bp-font-mono);');
  for (const k of Object.keys(tiers.text)) {
    lines.push(`  --text-${k}: var(--bp-text-${k});`);
    lines.push(`  --text-${k}--line-height: var(--bp-text-${k}-lh);`);
  }
  for (const k of Object.keys(tiers.radius)) {
    lines.push(`  --radius-${k}: var(--bp-radius-${k});`);
  }
  for (const k of ['xs', 'sm', 'md', 'lg']) {
    lines.push(`  --shadow-${k}: var(--bp-shadow-${k});`);
  }
  lines.push('  --ease-standard: var(--bp-ease-standard);');
  lines.push('  --ease-exit: var(--bp-ease-exit);');
  lines.push('}');
  return lines.join('\n') + '\n';
}

export async function renderThemeFiles(options?: { check?: boolean }): Promise<string[]> {
  const check = options?.check ?? false;
  const palette = buildPalette();
  const changed: string[] = [];

  const palettePath = join(tokensDir, 'palette.gen.ts');
  const paletteContent = serializePalette(palette);
  const paletteCurrent = readOrNull(palettePath);
  if (paletteCurrent !== paletteContent) {
    changed.push(palettePath);
    if (!check) writeFileSync(palettePath, paletteContent);
  }
  if (check && paletteCurrent === null) {
    return [...changed, join(stylesDir, 'theme-vars.css'), join(stylesDir, 'theme-bridge.css')];
  }

  const semantic: Semantic = await import(semanticUrl);
  const varsPath = join(stylesDir, 'theme-vars.css');
  const bridgePath = join(stylesDir, 'theme-bridge.css');
  const varsContent = renderVars(palette, semantic);
  const bridgeContent = renderBridge();

  for (const [path, content] of [
    [varsPath, varsContent],
    [bridgePath, bridgeContent],
  ] as const) {
    if (readOrNull(path) !== content) {
      changed.push(path);
      if (!check) writeFileSync(path, content);
    }
  }
  return changed;
}

