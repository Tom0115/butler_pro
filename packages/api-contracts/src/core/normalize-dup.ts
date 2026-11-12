import { foldFullwidth, stripInvisible } from './text-field.js';

export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';

  return foldFullwidth(stripInvisible(s))
    .replace(/\s+/g, '')
    .toLowerCase();
}
