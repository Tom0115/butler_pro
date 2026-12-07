export interface ProductLabelInput {
  name: string;
  code?: string | null;
  spec?: string | null;
  brandName?: string | null;
}

export function formatProductLabel(p: ProductLabelInput): string {
  const head = [p.code, p.name, p.spec]
    .map((s) => (s ?? '').trim())
    .filter((s) => s.length > 0)
    .join(' ');
  const brand = (p.brandName ?? '').trim();
  return brand.length > 0 ? `${head}（${brand}）` : head;
}
