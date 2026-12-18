import { tryMoneyText } from './money';

export function groupDigits(text: string): string {
  if (!text) return '';
  const parts = String(text).split('.');
  const grouped = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.length > 1 ? `${grouped}.${parts[1]}` : grouped;
}

export function money(v: string | number | null | undefined): string {
  const text = tryMoneyText(v);
  if (text == null) return '—';
  const [int, frac] = text.split('.');
  return `¥${groupDigits(int)}.${frac}`;
}
