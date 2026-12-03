import { prepareDerivedText, WHITESPACE_RUN_RE } from './text-field.js';

export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';

  return prepareDerivedText(s).replace(WHITESPACE_RUN_RE, '').toLowerCase();
}
