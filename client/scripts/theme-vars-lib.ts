import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileTokens } from '../src/styles/tokens/engine/compiler.ts';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const generatedDir = join(scriptDir, '..', 'src', 'styles', 'tokens', 'generated');

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export function renderThemeFiles(options?: { check?: boolean }): string[] {
  const check = options?.check ?? false;
  const compiled = compileTokens();
  const targets: ReadonlyArray<readonly [string, string]> = [
    [join(generatedDir, 'tokens.gen.ts'), compiled.tokensTs],
    [join(generatedDir, 'vars.gen.css'), compiled.varsCss],
    [join(generatedDir, 'tailwind.gen.css'), compiled.tailwindCss],
  ];

  const changed: string[] = [];
  if (!check) {
    mkdirSync(generatedDir, { recursive: true });
  }
  for (const [path, content] of targets) {
    if (readOrNull(path) !== content) {
      changed.push(path);
      if (!check) {
        writeFileSync(path, content);
      }
    }
  }
  return changed;
}
