import { foldFullwidth, stripInvisible } from '@butler/api-contracts';

export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';

  return foldFullwidth(stripInvisible(s))
    .replace(/\s+/g, '')
    .toLowerCase();
}

export const nameNormOf = (s: string): string => normalizeForDup(s);
