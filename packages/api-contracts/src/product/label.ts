export interface ProductLabelInput {
  name: string;
  code?: string | null;
  spec?: string | null;
  brandName?: string | null;
}

export function formatProductLabel(p: ProductLabelInput): string {
  const segments = [p.spec, p.brandName, p.code]
    .map((s) => (s ?? '').trim())
    .filter((s) => s.length > 0);
  if (segments.length === 0) return p.name;
  return `${p.name}（${segments.join('，')}）`;
}
