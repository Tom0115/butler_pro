export type ProductDeleteBlock = 'referenced' | 'has_stock' | 'has_records';

export interface ProductDeleteFacts {
  hasStock: boolean;
  recordCount: number;
  refCount: number;
}

export function classifyProductDeleteBlock(facts: ProductDeleteFacts): ProductDeleteBlock | null {
  if (facts.refCount > 0) return 'referenced';
  if (facts.hasStock) return 'has_stock';
  if (facts.recordCount > 0) return 'has_records';
  return null;
}
