import { foldFullwidth, stripInvisible } from '@butler/api-contracts';




export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';

  return foldFullwidth(stripInvisible(s))
    .replace(/\s+/g, '')
    .toLowerCase();
}


export const DUP_SEPARATOR = '\u0001';


export function dupKeyOf(
  name: string,
  spec: string | null | undefined,
  brandId: number | bigint | null | undefined,
): string {
  return `${normalizeForDup(name)}${DUP_SEPARATOR}${normalizeForDup(spec ?? '')}${DUP_SEPARATOR}${brandId != null ? String(brandId) : ''}`;
}
