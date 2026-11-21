import { foldFullwidth, stripInvisible } from './text-field.js';

export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';

  return foldFullwidth(stripInvisible(s.normalize('NFC')))
    .replace(/\s+/g, '')
    .toLowerCase();
}
