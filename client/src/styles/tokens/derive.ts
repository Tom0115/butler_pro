export function withAlpha(hex: string, alpha: number): string {
  const full = hex.replace('#', '');
  const byte = (slice: string) => Number(`0x${slice}`);
  const r = byte(full.slice(0, 2));
  const g = byte(full.slice(2, 4));
  const b = byte(full.slice(4, 6));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
