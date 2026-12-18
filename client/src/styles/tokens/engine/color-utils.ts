const HEX_6_RE = /^#[0-9a-fA-F]{6}$/;

export function withAlpha(hex: string, alpha: number): string {
  if (!HEX_6_RE.test(hex)) {
    throw new Error(`[tokens] withAlpha expects 6-digit hex (#rrggbb), received: ${hex}`);
  }
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
    throw new Error(`[tokens] withAlpha expects alpha in [0, 1], received: ${alpha}`);
  }
  const r = Number(`0x${hex.slice(1, 3)}`);
  const g = Number(`0x${hex.slice(3, 5)}`);
  const b = Number(`0x${hex.slice(5, 7)}`);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function mixHex(from: string, to: string, amount: number): string {
  if (!HEX_6_RE.test(from) || !HEX_6_RE.test(to)) {
    throw new Error(`[tokens] mixHex expects 6-digit hex (#rrggbb), received: ${from}, ${to}`);
  }
  if (!Number.isFinite(amount) || amount < 0 || amount > 1) {
    throw new Error(`[tokens] mixHex expects amount in [0, 1], received: ${amount}`);
  }
  const channels = [1, 3, 5].map((offset) => {
    const a = Number(`0x${from.slice(offset, offset + 2)}`);
    const b = Number(`0x${to.slice(offset, offset + 2)}`);
    return Math.round(a * (1 - amount) + b * amount)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

export function toKebabCase(input: string): string {
  return input.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}
